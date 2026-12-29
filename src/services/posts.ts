import {
  createRealtimeChannelName,
  requireSupabase,
  supabase,
} from '../lib/supabase';
import type {
  PollWithDetails,
  PostComment,
  PostType,
  PostWithRelations,
  Profile,
} from '../types/database';
import { PUBLIC_PROFILE_COLUMNS } from './profiles';
import { removePostImageByUrl, uploadPostImage } from './storage';
import {
  MissingBackendFeatureError,
  REPOST_BACKEND_AVAILABLE,
  VIDEO_VIEWS_BACKEND_AVAILABLE,
  validateRepostAttempt,
} from '../lib/profileSocialCapabilities';

export {
  MissingBackendFeatureError,
  REPOST_BACKEND_AVAILABLE,
  VIDEO_VIEWS_BACKEND_AVAILABLE,
};

interface RawPollRow {
  id: string;
  post_id: string;
  question: string;
  created_at: string;
  poll_options: Array<{
    id: string;
    poll_id: string;
    label: string;
    position: number;
  }> | null;
}

interface RawPostRow {
  id: string;
  author_id: string;
  content: string | null;
  image_url: string | null;
  category: string;
  post_type: PostType;
  created_at: string;
  updated_at: string;
  author: Profile;
  post_likes?: Array<{ count: number }> | { count: number } | null;
  post_comments?: Array<{ count: number }> | { count: number } | null;
  polls: RawPollRow | RawPollRow[] | null;
}

function extractRawPoll(
  value: RawPollRow | RawPollRow[] | null | undefined
): RawPollRow | null {
  if (!value) return null;
  if (Array.isArray(value)) return value[0] ?? null;
  return value.id ? value : null;
}

function extractEmbeddedCount(value: unknown): number {
  if (Array.isArray(value)) {
    const first = value[0] as { count?: unknown } | undefined;
    return Number(first?.count ?? 0) || 0;
  }
  if (value && typeof value === 'object') {
    return Number((value as { count?: unknown }).count ?? 0) || 0;
  }
  return 0;
}

async function hydratePosts(
  rawPosts: RawPostRow[],
  currentUserId: string | null
): Promise<PostWithRelations[]> {
  if (rawPosts.length === 0) return [];
  const client = requireSupabase();
  const postIds = rawPosts.map((p) => p.id);
  const pollIds = rawPosts
    .map((p) => extractRawPoll(p.polls)?.id ?? null)
    .filter((id): id is string => Boolean(id));

  const [myLikesRes, savesRes, pollResultsRes] = await Promise.all([
    currentUserId
      ? client
          .from('post_likes')
          .select('post_id')
          .eq('user_id', currentUserId)
          .in('post_id', postIds)
      : Promise.resolve({ data: [], error: null }),
    currentUserId
      ? client
          .from('saved_posts')
          .select('post_id')
          .eq('user_id', currentUserId)
          .in('post_id', postIds)
      : Promise.resolve({ data: [], error: null }),
    pollIds.length > 0
      ? client.rpc('get_poll_results', { p_poll_ids: pollIds })
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (myLikesRes.error) throw myLikesRes.error;
  if (savesRes.error) throw savesRes.error;
  if (pollResultsRes.error) throw pollResultsRes.error;

  const likedSet = new Set<string>(
    (myLikesRes.data ?? []).map((row: { post_id: string }) => row.post_id)
  );

  const savedSet = new Set<string>(
    (savesRes.data ?? []).map((s: { post_id: string }) => s.post_id)
  );

  interface PollResultRow {
    poll_id: string;
    option_id: string;
    votes_count: number | string;
    user_voted: boolean;
  }

  const optionCountsByPoll = new Map<string, Map<string, number>>();
  const totalVotesByPoll = new Map<string, number>();
  const userVotedOptionByPoll = new Map<string, string>();

  for (const row of (pollResultsRes.data ?? []) as PollResultRow[]) {
    const count = Number(row.votes_count) || 0;
    if (!optionCountsByPoll.has(row.poll_id)) {
      optionCountsByPoll.set(row.poll_id, new Map());
    }
    optionCountsByPoll.get(row.poll_id)!.set(row.option_id, count);
    totalVotesByPoll.set(
      row.poll_id,
      (totalVotesByPoll.get(row.poll_id) ?? 0) + count
    );
    if (currentUserId && row.user_voted) {
      userVotedOptionByPoll.set(row.poll_id, row.option_id);
    }
  }

  return rawPosts.map((post) => {
    const rawPoll = extractRawPoll(post.polls);
    let poll: PollWithDetails | null = null;

    if (rawPoll) {
      const optionCounts = optionCountsByPoll.get(rawPoll.id);
      const sortedOptions = [...(rawPoll.poll_options ?? [])]
        .sort((a, b) => a.position - b.position)
        .map((opt) => ({
          ...opt,
          votes_count: optionCounts?.get(opt.id) ?? 0,
        }));

      poll = {
        id: rawPoll.id,
        post_id: rawPoll.post_id,
        question: rawPoll.question,
        created_at: rawPoll.created_at,
        options: sortedOptions,
        total_votes: totalVotesByPoll.get(rawPoll.id) ?? 0,
        user_voted_option_id: userVotedOptionByPoll.get(rawPoll.id) ?? null,
      };
    }

    return {
      id: post.id,
      author_id: post.author_id,
      content: post.content,
      image_url: post.image_url,
      category: post.category,
      post_type: post.post_type,
      created_at: post.created_at,
      updated_at: post.updated_at,
      author: post.author,
      likes_count: extractEmbeddedCount(post.post_likes),
      comments_count: extractEmbeddedCount(post.post_comments),
      is_liked: currentUserId ? likedSet.has(post.id) : false,
      is_saved: savedSet.has(post.id),
      poll,
    };
  });
}

const POST_SELECT = `
  *,
  author:profiles!posts_author_id_fkey(${PUBLIC_PROFILE_COLUMNS}),
  post_likes(count),
  post_comments(count),
  polls(
    id,
    post_id,
    question,
    created_at,
    poll_options(
      id,
      poll_id,
      label,
      position
    )
  )
`;

export interface PostCursor {
  createdAt: string;
  id: string;
}

export interface PostsPageResult {
  posts: PostWithRelations[];
  hasMore: boolean;
  nextCursor?: PostCursor | null;
}

function buildCompositeLtFilter(cursor: PostCursor): string {
  return `created_at.lt."${cursor.createdAt}",and(created_at.eq."${cursor.createdAt}",id.lt.${cursor.id})`;
}

export async function getFeedPostsPage(
  currentUserId: string | null,
  options?: { limit?: number; cursor?: PostCursor; beforeCreatedAt?: string }
): Promise<PostsPageResult> {
  const client = requireSupabase();
  const limit = Math.max(1, options?.limit ?? 12);

  let query = client
    .from('posts')
    .select(POST_SELECT)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);

  if (options?.cursor) {
    query = query.or(buildCompositeLtFilter(options.cursor));
  } else if (options?.beforeCreatedAt) {
    query = query.lt('created_at', options.beforeCreatedAt);
  }

  const { data, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as unknown as RawPostRow[];
  const hasMore = rows.length > limit;
  const pageRows = rows.slice(0, limit);
  const lastRow = pageRows[pageRows.length - 1];
  const posts = await hydratePosts(pageRows, currentUserId);
  return {
    posts,
    hasMore,
    nextCursor: hasMore && lastRow ? { createdAt: lastRow.created_at, id: lastRow.id } : null,
  };
}

export async function getFeedPosts(
  currentUserId: string | null,
  limit = 12
): Promise<PostWithRelations[]> {
  const { posts } = await getFeedPostsPage(currentUserId, { limit });
  return posts;
}

export async function getPostById(
  postId: string,
  currentUserId: string | null
): Promise<PostWithRelations | null> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('posts')
    .select(POST_SELECT)
    .eq('id', postId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;
  const hydrated = await hydratePosts(
    [data as unknown as RawPostRow],
    currentUserId
  );
  return hydrated[0] ?? null;
}

export async function getPostsByIds(
  postIds: string[],
  currentUserId: string | null
): Promise<PostWithRelations[]> {
  const uniqueIds = Array.from(new Set(postIds.filter(Boolean)));
  if (uniqueIds.length === 0) return [];
  return fetchHydratedPostsInIdOrder(uniqueIds, currentUserId);
}

export async function getUserPostsPage(
  targetUserId: string,
  currentUserId: string | null,
  options?: { limit?: number; cursor?: PostCursor; beforeCreatedAt?: string }
): Promise<PostsPageResult> {
  const client = requireSupabase();
  const limit = Math.max(1, options?.limit ?? 12);

  let query = client
    .from('posts')
    .select(POST_SELECT)
    .eq('author_id', targetUserId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);

  if (options?.cursor) {
    query = query.or(buildCompositeLtFilter(options.cursor));
  } else if (options?.beforeCreatedAt) {
    query = query.lt('created_at', options.beforeCreatedAt);
  }

  const { data, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as unknown as RawPostRow[];
  const hasMore = rows.length > limit;
  const pageRows = rows.slice(0, limit);
  const lastRow = pageRows[pageRows.length - 1];
  const posts = await hydratePosts(pageRows, currentUserId);
  return {
    posts,
    hasMore,
    nextCursor: hasMore && lastRow ? { createdAt: lastRow.created_at, id: lastRow.id } : null,
  };
}

export async function getUserPosts(
  targetUserId: string,
  currentUserId: string | null
): Promise<PostWithRelations[]> {
  const { posts } = await getUserPostsPage(targetUserId, currentUserId, {
    limit: 12,
  });
  return posts;
}

async function fetchHydratedPostsInIdOrder(
  postIds: string[],
  currentUserId: string | null
): Promise<PostWithRelations[]> {
  if (postIds.length === 0) return [];
  const client = requireSupabase();
  const { data, error } = await client
    .from('posts')
    .select(POST_SELECT)
    .in('id', postIds);

  if (error) throw error;
  const hydrated = await hydratePosts(
    (data ?? []) as unknown as RawPostRow[],
    currentUserId
  );
  const byId = new Map(hydrated.map((p) => [p.id, p]));
  const ordered: PostWithRelations[] = [];
  for (const id of postIds) {
    const item = byId.get(id);
    if (item) ordered.push(item);
  }
  return ordered;
}

export async function getUserLikedPostsPage(
  targetUserId: string,
  currentUserId: string | null,
  options?: { limit?: number; cursor?: PostCursor }
): Promise<PostsPageResult> {
  const client = requireSupabase();
  const limit = Math.max(1, options?.limit ?? 12);

  let query = client
    .from('post_likes')
    .select('id, post_id, created_at')
    .eq('user_id', targetUserId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);

  if (options?.cursor) {
    query = query.or(buildCompositeLtFilter(options.cursor));
  }

  const { data: likedRows, error: likedErr } = await query;
  if (likedErr) throw likedErr;
  const rows = (likedRows ?? []) as Array<{
    id: string;
    post_id: string;
    created_at: string;
  }>;
  const hasMore = rows.length > limit;
  const pageRows = rows.slice(0, limit);
  const lastRow = pageRows[pageRows.length - 1];
  const postIds = pageRows.map((r) => r.post_id);
  const posts = await fetchHydratedPostsInIdOrder(postIds, currentUserId);

  return {
    posts,
    hasMore,
    nextCursor: hasMore && lastRow ? { createdAt: lastRow.created_at, id: lastRow.id } : null,
  };
}

export async function getUserLikedPosts(
  targetUserId: string,
  currentUserId: string | null
): Promise<PostWithRelations[]> {
  const { posts } = await getUserLikedPostsPage(targetUserId, currentUserId, {
    limit: 12,
  });
  return posts;
}

export async function getUserRepliedPostsPage(
  targetUserId: string,
  currentUserId: string | null,
  options?: {
    limit?: number;
    cursor?: PostCursor;
    excludePostIds?: Set<string>;
  }
): Promise<PostsPageResult> {
  const client = requireSupabase();
  const limit = Math.max(1, options?.limit ?? 12);
  let scanCursor: PostCursor | undefined = options?.cursor;
  const batchSize = Math.max(limit * 3, 30);

  const seenOnPage = new Set<string>();
  const collectedIds: string[] = [];
  let hasMore = false;
  let nextCursor: PostCursor | null = null;

  while (true) {
    let query = client
      .from('post_comments')
      .select('id, post_id, created_at')
      .eq('author_id', targetUserId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(batchSize);

    if (scanCursor) {
      query = query.or(buildCompositeLtFilter(scanCursor));
    }

    const { data: commentRows, error: commentErr } = await query;
    if (commentErr) throw commentErr;

    const rows = (commentRows ?? []) as Array<{
      id: string;
      post_id: string;
      created_at: string;
    }>;
    if (rows.length === 0) {
      hasMore = false;
      nextCursor = null;
      break;
    }

    let stoppedEarly = false;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (options?.excludePostIds?.has(row.post_id) || seenOnPage.has(row.post_id)) {
        nextCursor = { createdAt: row.created_at, id: row.id };
        continue;
      }
      if (collectedIds.length >= limit) {
        hasMore = true;
        stoppedEarly = true;
        break;
      }
      seenOnPage.add(row.post_id);
      collectedIds.push(row.post_id);
      nextCursor = { createdAt: row.created_at, id: row.id };
    }

    if (stoppedEarly) break;

    const lastScanned = rows[rows.length - 1];
    scanCursor = { createdAt: lastScanned.created_at, id: lastScanned.id };
    nextCursor = scanCursor;

    if (rows.length < batchSize) {
      hasMore = false;
      nextCursor = null;
      break;
    }
  }

  const posts = await fetchHydratedPostsInIdOrder(collectedIds, currentUserId);
  return {
    posts,
    hasMore,
    nextCursor: hasMore ? nextCursor : null,
  };
}

export async function getUserRepliedPosts(
  targetUserId: string,
  currentUserId: string | null
): Promise<PostWithRelations[]> {
  const { posts } = await getUserRepliedPostsPage(targetUserId, currentUserId, {
    limit: 12,
  });
  return posts;
}

export async function getUserRepostedPostsPage(
  _targetUserId: string,
  _currentUserId: string | null,
  _options?: { limit?: number; cursor?: PostCursor }
): Promise<PostsPageResult> {
  // Backend table `post_reposts` is not provisioned yet (pending Migration 016).
  // Return an empty result cleanly rather than issuing failing REST queries or using mock/localStorage data.
  return {
    posts: [],
    hasMore: false,
    nextCursor: null,
  };
}

export async function togglePostRepost(params: {
  postId: string;
  userId: string;
  authorId: string;
  currentlyReposted: boolean;
}): Promise<boolean> {
  return validateRepostAttempt(params);
}

export async function getSavedPostsPage(
  currentUserId: string,
  options?: { limit?: number; cursor?: PostCursor }
): Promise<PostsPageResult> {
  const client = requireSupabase();
  const limit = Math.max(1, options?.limit ?? 12);

  let query = client
    .from('saved_posts')
    .select('id, post_id, created_at')
    .eq('user_id', currentUserId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);

  if (options?.cursor) {
    query = query.or(buildCompositeLtFilter(options.cursor));
  }

  const { data: savedRows, error: savedErr } = await query;
  if (savedErr) throw savedErr;
  const rows = (savedRows ?? []) as Array<{
    id: string;
    post_id: string;
    created_at: string;
  }>;
  const hasMore = rows.length > limit;
  const pageRows = rows.slice(0, limit);
  const lastRow = pageRows[pageRows.length - 1];
  const postIds = pageRows.map((r) => r.post_id);
  const posts = await fetchHydratedPostsInIdOrder(postIds, currentUserId);

  return {
    posts,
    hasMore,
    nextCursor: hasMore && lastRow ? { createdAt: lastRow.created_at, id: lastRow.id } : null,
  };
}

export async function getSavedPosts(
  currentUserId: string
): Promise<PostWithRelations[]> {
  const { posts } = await getSavedPostsPage(currentUserId, {
    limit: 12,
  });
  return posts;
}

export async function searchPosts(
  query: string,
  currentUserId: string | null
): Promise<PostWithRelations[]> {
  const client = requireSupabase();
  const trimmed = query.trim();
  if (!trimmed) return [];

  const { data, error } = await client
    .from('posts')
    .select(POST_SELECT)
    .ilike('content', `%${trimmed}%`)
    .order('created_at', { ascending: false })
    .limit(20);

  if (error) throw error;
  return hydratePosts((data ?? []) as unknown as RawPostRow[], currentUserId);
}

export async function createPost(params: {
  authorId: string;
  content?: string;
  imageFile?: File | null;
  poll?: {
    question: string;
    options: string[];
  } | null;
}): Promise<PostWithRelations> {
  const client = requireSupabase();
  const trimmedContent = params.content?.trim() || null;
  const hasPoll = Boolean(
    params.poll &&
      params.poll.question.trim().length > 0 &&
      params.poll.options.filter((o) => o.trim().length > 0).length >= 2
  );

  if (!trimmedContent && !params.imageFile && !hasPoll) {
    throw new Error('Add text, an image, or a poll before publishing.');
  }

  let imageUrl: string | null = null;
  if (params.imageFile) {
    imageUrl = await uploadPostImage(params.authorId, params.imageFile);
  }

  const postType: PostType = hasPoll
    ? 'poll'
    : imageUrl
      ? 'image'
      : 'text';

  const { data: postRow, error: postError } = await client
    .from('posts')
    .insert({
      author_id: params.authorId,
      content: trimmedContent,
      image_url: imageUrl,
      category: 'eFootball',
      post_type: postType,
    })
    .select('id')
    .single();

  if (postError) throw postError;

  if (hasPoll && params.poll) {
    const cleanOptions = params.poll.options
      .map((opt) => opt.trim())
      .filter((opt) => opt.length > 0);

    const { data: pollRow, error: pollError } = await client
      .from('polls')
      .insert({
        post_id: postRow.id,
        question: params.poll.question.trim(),
      })
      .select('id')
      .single();

    if (pollError) throw pollError;

    const { error: optionsError } = await client.from('poll_options').insert(
      cleanOptions.map((label, idx) => ({
        poll_id: pollRow.id,
        label,
        position: idx,
      }))
    );

    if (optionsError) throw optionsError;
  }

  const created = await getPostById(postRow.id, params.authorId);
  if (!created) throw new Error('Unable to load created post.');
  return created;
}

export async function deletePost(
  postId: string,
  options?: { imageUrl?: string | null }
): Promise<void> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('posts')
    .delete()
    .eq('id', postId)
    .select('id');

  if (error) {
    const code =
      typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : '';
    if (code === '42501' || /row-level security/i.test(error.message ?? '')) {
      throw new Error(
        'Permission denied: administrator permission is required to delete another user’s post.'
      );
    }
    throw error;
  }

  if (!data || data.length === 0) {
    throw new Error(
      'Unable to delete this post. Please make sure you have permission and try again.'
    );
  }

  if (options?.imageUrl) {
    try {
      await removePostImageByUrl(options.imageUrl);
    } catch {
      // Best-effort storage cleanup
    }
  }
}

export async function togglePostLike(
  postId: string,
  userId: string,
  currentlyLiked: boolean
): Promise<boolean> {
  const client = requireSupabase();
  if (currentlyLiked) {
    const { error } = await client
      .from('post_likes')
      .delete()
      .eq('post_id', postId)
      .eq('user_id', userId);
    if (error) throw error;
    return false;
  } else {
    const { error } = await client
      .from('post_likes')
      .insert({ post_id: postId, user_id: userId });
    if (error) throw error;
    return true;
  }
}

export async function toggleSavePost(
  postId: string,
  userId: string,
  currentlySaved: boolean
): Promise<boolean> {
  const client = requireSupabase();
  if (currentlySaved) {
    const { error } = await client
      .from('saved_posts')
      .delete()
      .eq('post_id', postId)
      .eq('user_id', userId);
    if (error) throw error;
    return false;
  } else {
    const { error } = await client
      .from('saved_posts')
      .insert({ post_id: postId, user_id: userId });
    if (error) throw error;
    return true;
  }
}

export async function voteOnPoll(
  pollId: string,
  optionId: string,
  userId: string
): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.from('poll_votes').insert({
    poll_id: pollId,
    option_id: optionId,
    user_id: userId,
  });
  if (error) throw error;
}

export interface CommentsPageResult {
  comments: PostComment[];
  hasMore: boolean;
  oldestCursor: PostCursor | null;
}

export async function getPostCommentsPage(
  postId: string,
  options?: { limit?: number; beforeCursor?: PostCursor }
): Promise<CommentsPageResult> {
  const client = requireSupabase();
  const limit = Math.max(1, options?.limit ?? 20);

  let query = client
    .from('post_comments')
    .select(
      `
      *,
      author:profiles!post_comments_author_id_fkey(${PUBLIC_PROFILE_COLUMNS})
    `
    )
    .eq('post_id', postId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);

  if (options?.beforeCursor) {
    query = query.or(buildCompositeLtFilter(options.beforeCursor));
  }

  const { data, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as unknown as PostComment[];
  const hasMore = rows.length > limit;
  const pageDesc = rows.slice(0, limit);
  const oldest = pageDesc[pageDesc.length - 1];

  return {
    comments: pageDesc.reverse(),
    hasMore,
    oldestCursor:
      hasMore && oldest ? { createdAt: oldest.created_at, id: oldest.id } : null,
  };
}

export async function getPostComments(postId: string): Promise<PostComment[]> {
  const { comments } = await getPostCommentsPage(postId, { limit: 50 });
  return comments;
}

export async function getPostCommentsByIds(
  postId: string,
  commentIds: readonly string[]
): Promise<PostComment[]> {
  const uniqueIds = Array.from(
    new Set(commentIds.map((id) => id.trim()).filter(Boolean))
  );
  if (!postId || uniqueIds.length === 0) {
    return [];
  }

  const client = requireSupabase();
  const { data, error } = await client
    .from('post_comments')
    .select(
      `
      *,
      author:profiles!post_comments_author_id_fkey(${PUBLIC_PROFILE_COLUMNS})
    `
    )
    .eq('post_id', postId)
    .in('id', uniqueIds.slice(0, 100));

  if (error) throw error;
  return (data ?? []) as unknown as PostComment[];
}

export async function addPostComment(params: {
  postId: string;
  authorId: string;
  content: string;
  parentCommentId?: string | null;
}): Promise<PostComment> {
  const client = requireSupabase();
  const trimmed = params.content.trim();
  if (!trimmed) {
    throw new Error('Comment cannot be empty.');
  }

  const parentId = params.parentCommentId?.trim() || null;
  const insertPayload: {
    post_id: string;
    author_id: string;
    content: string;
    parent_comment_id?: string;
  } = {
    post_id: params.postId,
    author_id: params.authorId,
    content: trimmed,
  };
  if (parentId) {
    insertPayload.parent_comment_id = parentId;
  }

  const { data, error } = await client
    .from('post_comments')
    .insert(insertPayload)
    .select(
      `
      *,
      author:profiles!post_comments_author_id_fkey(${PUBLIC_PROFILE_COLUMNS})
    `
    )
    .single();

  if (error) throw error;
  return data as unknown as PostComment;
}

export async function deletePostComment(commentId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('post_comments')
    .delete()
    .eq('id', commentId);
  if (error) throw error;
}

export interface PollVoteTotals {
  optionCounts: Map<string, number>;
  totalVotes: number;
  userVotedOptionId: string | null;
}

export async function getSinglePollTotals(
  pollId: string,
  currentUserId: string | null
): Promise<PollVoteTotals> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_poll_results', {
    p_poll_ids: [pollId],
  });
  if (error) throw error;

  const optionCounts = new Map<string, number>();
  let totalVotes = 0;
  let userVotedOptionId: string | null = null;

  for (const row of (data ?? []) as Array<{
    poll_id: string;
    option_id: string;
    votes_count: number | string;
    user_voted: boolean;
  }>) {
    if (row.poll_id !== pollId) continue;
    const count = Number(row.votes_count) || 0;
    optionCounts.set(row.option_id, count);
    totalVotes += count;
    if (currentUserId && row.user_voted) {
      userVotedOptionId = row.option_id;
    }
  }

  return { optionCounts, totalVotes, userVotedOptionId };
}

export interface PostChangeEvent {
  eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  postId: string | null;
  authorId: string | null;
}

export interface FeedSubscriptionHandlers {
  onPostsChange?: () => void;
  onPostEvents?: (events: PostChangeEvent[]) => void;
}

export function subscribeToFeedUpdates(
  handlers: (() => void) | FeedSubscriptionHandlers
): () => void {
  const client = supabase;
  if (!client) return () => {};

  const resolved: FeedSubscriptionHandlers =
    typeof handlers === 'function' ? { onPostsChange: handlers } : handlers;

  let postsTimer: number | null = null;
  let queuedEvents: PostChangeEvent[] = [];

  const flushEvents = () => {
    postsTimer = null;
    const batch = queuedEvents;
    queuedEvents = [];
    if (batch.length > 0) {
      resolved.onPostEvents?.(batch);
    }
    resolved.onPostsChange?.();
  };

  const channel = client
    .channel(createRealtimeChannelName('public-feed-changes'))
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'posts' },
      (payload) => {
        const eventType = payload.eventType as 'INSERT' | 'UPDATE' | 'DELETE';
        const row = (payload.new ?? payload.old ?? null) as
          | { id?: string; author_id?: string }
          | null;
        queuedEvents.push({
          eventType,
          postId: row?.id ? String(row.id) : null,
          authorId: row?.author_id ? String(row.author_id) : null,
        });
        if (postsTimer !== null) window.clearTimeout(postsTimer);
        postsTimer = window.setTimeout(flushEvents, 300);
      }
    );

  channel.subscribe();

  return () => {
    if (postsTimer !== null) {
      window.clearTimeout(postsTimer);
      postsTimer = null;
    }
    queuedEvents = [];
    void client.removeChannel(channel);
  };
}
