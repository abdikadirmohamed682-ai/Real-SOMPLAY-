// Phase 2 capability flags: database tables/columns for reposts and video
// post views do not exist yet in migrations 001-015.
export const REPOST_BACKEND_AVAILABLE = false;
export const VIDEO_VIEWS_BACKEND_AVAILABLE = false;

export class MissingBackendFeatureError extends Error {
  readonly code = 'MISSING_BACKEND_FEATURE';
  constructor(message: string) {
    super(message);
    this.name = 'MissingBackendFeatureError';
  }
}

export function validateRepostAttempt(params: {
  userId: string;
  authorId: string;
  currentlyReposted: boolean;
}): boolean {
  if (params.userId === params.authorId) {
    throw new Error('You can only repost posts published by other users.');
  }
  if (!REPOST_BACKEND_AVAILABLE) {
    throw new MissingBackendFeatureError(
      'Repost cannot be saved yet: database table `post_reposts` and RLS policies (Migration 016) are required.'
    );
  }
  return !params.currentlyReposted;
}
