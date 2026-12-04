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
import { uploadPostImage } from './storage';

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
  polls: Array<{
    id: string;
    post_id: string;
    question: string;
    created_at: string;
    poll_options: Array<{
      id: string;
      poll_id: string;
      label: string;
      position: number;
    }>;
  }>;
}

async function hydratePosts(
  rawPosts: RawPostRow[],
  currentUserId: string | null
): Promise<PostWithRelations[]> {
  if (rawPosts.length === 0) return [];
  const client = requireSupabase();
  const postIds = rawPosts.map((p) => p.id);
  const pollIds = rawPosts
    .flatMap((p) => p.polls ?? [])
    .map((poll) => poll.id);

  const [likesRes, commentsRes, savesRes, pollResultsRes] = await Promise.all([
    client
      .from('post_likes')
      .select('post_id, user_id')
      .in('post_id', postIds),
    client
      .from('post_comments')
      .select('post_id')
      .in('post_id', postIds),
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

  if (likesRes.error) throw likesRes.error;
  if (commentsRes.error) throw commentsRes.error;
  if (savesRes.error) throw savesRes.error;
  if (pollResultsRes.error) throw pollResultsRes.error;

  const likesByPost = new Map<string, Set<string>>();
  for (const row of likesRes.data ?? []) {
    if (!likesByPost.has(row.post_id)) likesByPost.set(row.post_id, new Set());
    likesByPost.get(row.post_id)!.add(row.user_id);
  }

  const commentsCountByPost = new Map<string, number>();
  for (const row of commentsRes.data ?? []) {
    commentsCountByPost.set(
      row.post_id,
      (commentsCountByPost.get(row.post_id) ?? 0) + 1
    );
  }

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
    const likers = likesByPost.get(post.id);
    const rawPoll = post.polls?.[0] ?? null;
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
      likes_count: likers?.size ?? 0,
      comments_count: commentsCountByPost.get(post.id) ?? 0,
      is_liked: currentUserId ? (likers?.has(currentUserId) ?? false) : false,
      is_saved: savedSet.has(post.id),
      poll,
    };
  });
}

const POST_SELECT = `
  *,
  author:profiles!posts_author_id_fkey(${PUBLIC_PROFILE_COLUMNS}),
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

export async function getFeedPosts(
  currentUserId: string | null,
  limit = 30
): Promise<PostWithRelations[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('posts')
    .select(POST_SELECT)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw error;
  return hydratePosts((data ?? []) as unknown as RawPostRow[], currentUserId);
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

export async function getUserPosts(
  targetUserId: string,
  currentUserId: string | null
): Promise<PostWithRelations[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('posts')
    .select(POST_SELECT)
    .eq('author_id', targetUserId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return hydratePosts((data ?? []) as unknown as RawPostRow[], currentUserId);
}

export async function getUserLikedPosts(
  targetUserId: string,
  currentUserId: string | null
): Promise<PostWithRelations[]> {
  const client = requireSupabase();
  const { data: likedRows, error: likedErr } = await client
    .from('post_likes')
    .select('post_id')
    .eq('user_id', targetUserId)
    .order('created_at', { ascending: false });

  if (likedErr) throw likedErr;
  const postIds = (likedRows ?? []).map((r: { post_id: string }) => r.post_id);
  if (postIds.length === 0) return [];

  const { data, error } = await client
    .from('posts')
    .select(POST_SELECT)
    .in('id', postIds)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return hydratePosts((data ?? []) as unknown as RawPostRow[], currentUserId);
}

export async function getUserRepliedPosts(
  targetUserId: string,
  currentUserId: string | null
): Promise<PostWithRelations[]> {
  const client = requireSupabase();
  const { data: commentRows, error: commentErr } = await client
    .from('post_comments')
    .select('post_id')
    .eq('author_id', targetUserId)
    .order('created_at', { ascending: false });

  if (commentErr) throw commentErr;
  const postIds = Array.from(
    new Set((commentRows ?? []).map((r: { post_id: string }) => r.post_id))
  );
  if (postIds.length === 0) return [];

  const { data, error } = await client
    .from('posts')
    .select(POST_SELECT)
    .in('id', postIds)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return hydratePosts((data ?? []) as unknown as RawPostRow[], currentUserId);
}

export async function getSavedPosts(
  currentUserId: string
): Promise<PostWithRelations[]> {
  const client = requireSupabase();
  const { data: savedRows, error: savedErr } = await client
    .from('saved_posts')
    .select('post_id')
    .eq('user_id', currentUserId)
    .order('created_at', { ascending: false });

  if (savedErr) throw savedErr;
  const postIds = (savedRows ?? []).map((r: { post_id: string }) => r.post_id);
  if (postIds.length === 0) return [];

  const { data, error } = await client
    .from('posts')
    .select(POST_SELECT)
    .in('id', postIds)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return hydratePosts((data ?? []) as unknown as RawPostRow[], currentUserId);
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

export async function deletePost(postId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.from('posts').delete().eq('id', postId);
  if (error) throw error;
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

export async function getPostComments(postId: string): Promise<PostComment[]> {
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
    .order('created_at', { ascending: true });

  if (error) throw error;
  return (data ?? []) as unknown as PostComment[];
}

export async function addPostComment(params: {
  postId: string;
  authorId: string;
  content: string;
}): Promise<PostComment> {
  const client = requireSupabase();
  const trimmed = params.content.trim();
  if (!trimmed) {
    throw new Error('Comment cannot be empty.');
  }

  const { data, error } = await client
    .from('post_comments')
    .insert({
      post_id: params.postId,
      author_id: params.authorId,
      content: trimmed,
    })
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

export function subscribeToFeedUpdates(onUpdate: () => void): () => void {
  const client = supabase;
  if (!client) return () => {};

  let timer: number | null = null;
  const triggerDebounced = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      onUpdate();
    }, 400);
  };

  const channel = client
    .channel(createRealtimeChannelName('public-feed-changes'))
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'posts' },
      triggerDebounced
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'poll_votes' },
      triggerDebounced
    )
    .subscribe();

  return () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    void client.removeChannel(channel);
  };
}
