import {
  createRealtimeChannelName,
  requireSupabase,
  supabase,
} from '../lib/supabase';
import type {
  TrainingBannerFit,
  TrainingCardCategory,
  TrainingIconKey,
  TrainingPlayer,
  TrainingPlayerAttribute,
  TrainingPlayerWithAttributes,
} from '../types/database';
import {
  uploadTrainingPlayerBannerImage,
  uploadTrainingPlayerImage,
} from './storage';

export const TRAINING_CARD_CATEGORIES: Array<{
  key: TrainingCardCategory;
  label: string;
  rank: number;
}> = [
  { key: 'big_time', label: 'Big Time', rank: 1 },
  { key: 'epic', label: 'Epic', rank: 2 },
  { key: 'show_time', label: 'Show Time', rank: 3 },
  { key: 'legendary', label: 'Legendary', rank: 4 },
  { key: 'highlight', label: 'Highlight', rank: 5 },
  { key: 'featured', label: 'Featured', rank: 6 },
  { key: 'standard', label: 'Standard', rank: 7 },
];

export const DEFAULT_CARD_CATEGORY: TrainingCardCategory = 'standard';

export const DEFAULT_BANNER_SETTINGS: {
  banner_fit: TrainingBannerFit;
  banner_pos_x: number;
  banner_pos_y: number;
  banner_scale: number;
} = {
  banner_fit: 'smart_contain',
  banner_pos_x: 50,
  banner_pos_y: 50,
  banner_scale: 100,
};

export const TRAINING_BANNER_FIT_OPTIONS: Array<{
  key: TrainingBannerFit;
  label: string;
}> = [
  { key: 'smart_contain', label: 'Smart Fill' },
  { key: 'contain', label: 'Full Image' },
  { key: 'cover', label: 'Fill Banner' },
];

const CATEGORY_RANK_MAP = new Map<string, number>(
  TRAINING_CARD_CATEGORIES.map((c) => [c.key, c.rank])
);

const CATEGORY_LABEL_MAP = new Map<string, string>(
  TRAINING_CARD_CATEGORIES.map((c) => [c.key, c.label])
);

export function normalizeCardCategory(
  raw: string | null | undefined
): TrainingCardCategory {
  if (raw && CATEGORY_RANK_MAP.has(raw)) {
    return raw as TrainingCardCategory;
  }
  return DEFAULT_CARD_CATEGORY;
}

export function getCardCategoryLabel(
  raw: string | null | undefined
): string {
  return CATEGORY_LABEL_MAP.get(normalizeCardCategory(raw)) ?? 'Standard';
}

export function getCardCategoryRank(raw: string | null | undefined): number {
  return CATEGORY_RANK_MAP.get(normalizeCardCategory(raw)) ?? 7;
}

export function normalizeBannerFit(
  raw: string | null | undefined
): TrainingBannerFit {
  if (raw === 'smart_contain' || raw === 'contain' || raw === 'cover') {
    return raw;
  }
  return DEFAULT_BANNER_SETTINGS.banner_fit;
}

export function clampBannerPosition(value: number | null | undefined): number {
  if (typeof value !== 'number' || Number.isNaN(value)) return 50;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function clampBannerScale(value: number | null | undefined): number {
  if (typeof value !== 'number' || Number.isNaN(value)) return 100;
  return Math.max(60, Math.min(300, Math.round(value)));
}

export function normalizeTrainingRating(
  raw: number | string | null | undefined
): number | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = typeof raw === 'string' ? raw.trim() : String(raw);
  if (!trimmed) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (Number.isNaN(parsed)) return null;
  return Math.max(1, Math.min(150, parsed));
}

export function normalizeTrainingPosition(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase().slice(0, 16);
  return cleaned || null;
}

function hydrateTrainingPlayer<T extends TrainingPlayer>(row: T): T {
  const cleanBannerUrl =
    typeof row.banner_image_url === 'string' && row.banner_image_url.trim()
      ? row.banner_image_url.trim()
      : null;
  return {
    ...row,
    banner_image_url: cleanBannerUrl,
    card_category: normalizeCardCategory(row.card_category),
    rating: row.rating ?? null,
    player_position: row.player_position ?? null,
    banner_fit: normalizeBannerFit(row.banner_fit),
    banner_pos_x: clampBannerPosition(row.banner_pos_x),
    banner_pos_y: clampBannerPosition(row.banner_pos_y),
    banner_scale: clampBannerScale(row.banner_scale),
  };
}

export function sortTrainingPlayers<T extends TrainingPlayer>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const rankDiff =
      getCardCategoryRank(a.card_category) -
      getCardCategoryRank(b.card_category);
    if (rankDiff !== 0) return rankDiff;

    const timeA = a.created_at ? Date.parse(a.created_at) : 0;
    const timeB = b.created_at ? Date.parse(b.created_at) : 0;
    if (!Number.isNaN(timeA) && !Number.isNaN(timeB) && timeB !== timeA) {
      return timeB - timeA;
    }

    if (a.sort_order !== b.sort_order) {
      return a.sort_order - b.sort_order;
    }

    return a.id.localeCompare(b.id);
  });
}

const LEGACY_PLAYER_COLUMNS =
  'id, name, image_url, sort_order, is_demo, created_by, created_at, updated_at';

const EXTENDED_PLAYER_COLUMNS =
  'id, name, image_url, banner_image_url, sort_order, is_demo, card_category, rating, player_position, banner_fit, banner_pos_x, banner_pos_y, banner_scale, created_by, created_at, updated_at';

const EXTENDED_ATTRIBUTE_SELECT = `
  id,
  player_id,
  icon_key,
  value,
  position,
  created_at,
  updated_at
`;

function isMissingExtendedColumnError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const maybeErr = err as { code?: unknown; message?: unknown };
  const code = typeof maybeErr.code === 'string' ? maybeErr.code : '';
  const msg =
    typeof maybeErr.message === 'string' ? maybeErr.message.toLowerCase() : '';
  return (
    (code === '42703' || code === 'PGRST204') &&
    (msg.includes('card_category') ||
      msg.includes('banner_image_url') ||
      msg.includes('banner_fit') ||
      msg.includes('banner_pos_x') ||
      msg.includes('banner_pos_y') ||
      msg.includes('banner_scale') ||
      msg.includes('player_position') ||
      msg.includes('rating'))
  );
}

export const TRAINING_ICON_OPTIONS: Array<{
  key: TrainingIconKey;
  adminLabel: string;
}> = [
  { key: 'shooting', adminLabel: 'Shooting' },
  { key: 'passing', adminLabel: 'Passing' },
  { key: 'dribbling', adminLabel: 'Dribbling' },
  { key: 'dexterity', adminLabel: 'Dexterity' },
  { key: 'lower_body', adminLabel: 'Lower Body' },
  { key: 'aerial', adminLabel: 'Aerial' },
  { key: 'defending', adminLabel: 'Defending' },
  { key: 'gk1', adminLabel: 'GK 1' },
  { key: 'gk2', adminLabel: 'GK 2' },
  { key: 'gk3', adminLabel: 'GK 3' },
];

export function toReadableTrainingError(
  err: unknown,
  fallback: string
): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  if (err && typeof err === 'object') {
    const maybeErr = err as {
      code?: unknown;
      message?: unknown;
      details?: unknown;
      hint?: unknown;
    };
    const msg =
      typeof maybeErr.message === 'string' ? maybeErr.message.trim() : '';
    const code =
      typeof maybeErr.code === 'string' ? maybeErr.code.trim() : '';
    const details =
      typeof maybeErr.details === 'string' ? maybeErr.details.trim() : '';
    const hint =
      typeof maybeErr.hint === 'string' ? maybeErr.hint.trim() : '';

    if (isMissingExtendedColumnError(err)) {
      return 'The required Player Training database columns have not been configured yet. Please add the card category, banner image, and banner display columns in Supabase SQL Editor before saving these settings.';
    }
    if (code === 'PGRST205' || msg.includes('training_players')) {
      return 'Training players data is currently unavailable.';
    }
    if (code === '42501' || /row-level security/i.test(msg)) {
      return `Permission denied: authorized training staff access is required.${msg ? ` (${msg})` : ''}`;
    }
    if (msg) {
      const meta = [code, details, hint].filter(Boolean).join(' — ');
      return meta ? `${msg} (${meta})` : msg;
    }
  }
  return fallback;
}

function throwTrainingError(err: unknown, fallback: string): never {
  throw new Error(toReadableTrainingError(err, fallback));
}

export interface TrainingPlayersPageCursor {
  categoryIndex: number;
  lastCreatedAt: string | null;
  lastId: string | null;
}

export interface TrainingPlayersPageResult {
  players: TrainingPlayer[];
  hasMore: boolean;
  nextCursor: TrainingPlayersPageCursor | null;
}

function buildTrainingKeysetLtFilter(createdAt: string, id: string): string {
  return `created_at.lt."${createdAt}",and(created_at.eq."${createdAt}",id.lt.${id})`;
}

export async function getTrainingPlayersPage(options: {
  category?: 'all' | TrainingCardCategory;
  limit?: number;
  cursor?: TrainingPlayersPageCursor | null;
}): Promise<TrainingPlayersPageResult> {
  const client = requireSupabase();
  const category = options.category ?? 'all';
  const safeLimit = Math.max(1, Math.min(100, Math.round(options.limit ?? 10)));
  const startCursor: TrainingPlayersPageCursor = options.cursor ?? {
    categoryIndex: 0,
    lastCreatedAt: null,
    lastId: null,
  };

  const runLegacyPage = async (
    cursorCreatedAt: string | null,
    cursorId: string | null
  ): Promise<TrainingPlayersPageResult> => {
    if (category !== 'all' && category !== DEFAULT_CARD_CATEGORY) {
      return { players: [], hasMore: false, nextCursor: null };
    }

    let query = client
      .from('training_players')
      .select(LEGACY_PLAYER_COLUMNS)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(safeLimit + 1);

    if (cursorCreatedAt && cursorId) {
      query = query.or(buildTrainingKeysetLtFilter(cursorCreatedAt, cursorId));
    }

    const legacy = await query;
    if (legacy.error) {
      throwTrainingError(legacy.error, 'Unable to load training players.');
    }

    const rows = (legacy.data ?? []) as unknown as TrainingPlayer[];
    const hasMore = rows.length > safeLimit;
    const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
    const last = pageRows[pageRows.length - 1];

    return {
      players: pageRows.map(hydrateTrainingPlayer),
      hasMore,
      nextCursor:
        hasMore && last
          ? {
              categoryIndex: TRAINING_CARD_CATEGORIES.length - 1,
              lastCreatedAt: last.created_at,
              lastId: last.id,
            }
          : null,
    };
  };

  // Single-category deterministic keyset pagination
  if (category !== 'all') {
    const categoryIndex = Math.max(
      0,
      TRAINING_CARD_CATEGORIES.findIndex((item) => item.key === category)
    );
    let query = client
      .from('training_players')
      .select(EXTENDED_PLAYER_COLUMNS)
      .eq('card_category', category)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(safeLimit + 1);

    if (startCursor.lastCreatedAt && startCursor.lastId) {
      query = query.or(
        buildTrainingKeysetLtFilter(
          startCursor.lastCreatedAt,
          startCursor.lastId
        )
      );
    }

    const { data, error } = await query;
    if (error && isMissingExtendedColumnError(error)) {
      return runLegacyPage(startCursor.lastCreatedAt, startCursor.lastId);
    }
    if (error) {
      throwTrainingError(error, 'Unable to load training players.');
    }

    const rows = (data ?? []) as unknown as TrainingPlayer[];
    const hasMore = rows.length > safeLimit;
    const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
    const last = pageRows[pageRows.length - 1];

    return {
      players: pageRows.map(hydrateTrainingPlayer),
      hasMore,
      nextCursor:
        hasMore && last
          ? {
              categoryIndex,
              lastCreatedAt: last.created_at,
              lastId: last.id,
            }
          : null,
    };
  }

  // Unified 'all' mode: availability-first strict category priority with keyset cursor
  const collected: TrainingPlayer[] = [];
  let catIdx = Math.max(0, startCursor.categoryIndex);
  let cursorCreatedAt = startCursor.lastCreatedAt;
  let cursorId = startCursor.lastId;

  const queryCategory = async (targetCatIdx: number, limitRows: number, cAt: string | null, cId: string | null) => {
    const catKey = TRAINING_CARD_CATEGORIES[targetCatIdx].key;
    let query = client
      .from('training_players')
      .select(EXTENDED_PLAYER_COLUMNS)
      .eq('card_category', catKey)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limitRows);

    if (cAt && cId) {
      query = query.or(buildTrainingKeysetLtFilter(cAt, cId));
    }
    return query;
  };

  // Fast-path when continuing inside a known category: run 1 single query first
  if (catIdx < TRAINING_CARD_CATEGORIES.length && cursorCreatedAt && cursorId) {
    const { data, error } = await queryCategory(
      catIdx,
      safeLimit + 1,
      cursorCreatedAt,
      cursorId
    );
    if (error && isMissingExtendedColumnError(error)) {
      return runLegacyPage(cursorCreatedAt, cursorId);
    }
    if (error) {
      throwTrainingError(error, 'Unable to load training players.');
    }

    const rows = (data ?? []) as unknown as TrainingPlayer[];
    if (rows.length > safeLimit) {
      const pageRows = rows.slice(0, safeLimit);
      const last = pageRows[pageRows.length - 1];
      return {
        players: pageRows.map(hydrateTrainingPlayer),
        hasMore: true,
        nextCursor: {
          categoryIndex: catIdx,
          lastCreatedAt: last.created_at,
          lastId: last.id,
        },
      };
    }

    collected.push(...rows);
    catIdx += 1;
    cursorCreatedAt = null;
    cursorId = null;
  }

  // Parallel availability-first fetch across remaining categories (1 round-trip total)
  if (catIdx < TRAINING_CARD_CATEGORIES.length) {
    const remainingNeeded = safeLimit - collected.length;
    const perCategoryLimit = Math.max(1, remainingNeeded) + 1;
    const targetIndices: number[] = [];
    for (let i = catIdx; i < TRAINING_CARD_CATEGORIES.length; i += 1) {
      targetIndices.push(i);
    }

    const responses = await Promise.all(
      targetIndices.map((idx) => queryCategory(idx, perCategoryLimit, null, null))
    );

    for (const res of responses) {
      if (res.error && isMissingExtendedColumnError(res.error)) {
        return runLegacyPage(startCursor.lastCreatedAt, startCursor.lastId);
      }
      if (res.error) {
        throwTrainingError(res.error, 'Unable to load training players.');
      }
    }

    const rowLists = responses.map(
      (res) => (res.data ?? []) as unknown as TrainingPlayer[]
    );

    for (let offset = 0; offset < targetIndices.length; offset += 1) {
      const actualCatIdx = targetIndices[offset];
      const rows = rowLists[offset];
      const need = safeLimit - collected.length;

      if (need === 0) {
        // Exact boundary already filled: check in memory if any later category has rows
        if (rows.length > 0) {
          return {
            players: collected.map(hydrateTrainingPlayer),
            hasMore: true,
            nextCursor: {
              categoryIndex: actualCatIdx,
              lastCreatedAt: null,
              lastId: null,
            },
          };
        }
        continue;
      }

      if (rows.length > need) {
        collected.push(...rows.slice(0, need));
        const last = collected[collected.length - 1];
        return {
          players: collected.map(hydrateTrainingPlayer),
          hasMore: true,
          nextCursor: {
            categoryIndex: actualCatIdx,
            lastCreatedAt: last.created_at,
            lastId: last.id,
          },
        };
      }

      collected.push(...rows);
    }
  }

  return {
    players: collected.map(hydrateTrainingPlayer),
    hasMore: false,
    nextCursor: null,
  };
}

function escapeTrainingLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export async function searchTrainingPlayers(
  rawQuery: string,
  limit = 40
): Promise<TrainingPlayer[]> {
  const cleaned = rawQuery.trim().replace(/\s+/g, ' ');
  if (!cleaned) return [];

  const client = requireSupabase();
  const safeLimit = Math.max(1, Math.min(80, Math.round(limit)));
  const pattern = `%${escapeTrainingLikePattern(cleaned)}%`;

  let { data, error } = await client
    .from('training_players')
    .select(EXTENDED_PLAYER_COLUMNS)
    .ilike('name', pattern)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(safeLimit);

  if (error && isMissingExtendedColumnError(error)) {
    const legacy = await client
      .from('training_players')
      .select(LEGACY_PLAYER_COLUMNS)
      .ilike('name', pattern)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(safeLimit);
    data = legacy.data as typeof data;
    error = legacy.error;
  }

  if (error) {
    throwTrainingError(error, 'Unable to search training players.');
  }

  const hydrated = ((data ?? []) as unknown as TrainingPlayer[]).map(
    hydrateTrainingPlayer
  );
  return sortTrainingPlayers(hydrated);
}

export async function getTrainingPlayers(): Promise<TrainingPlayer[]> {
  const client = requireSupabase();
  let { data, error } = await client
    .from('training_players')
    .select(EXTENDED_PLAYER_COLUMNS)
    .order('created_at', { ascending: false });

  if (error && isMissingExtendedColumnError(error)) {
    const legacy = await client
      .from('training_players')
      .select(LEGACY_PLAYER_COLUMNS)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false });
    data = legacy.data as typeof data;
    error = legacy.error;
  }

  if (error) throwTrainingError(error, 'Unable to load training players.');
  const hydrated = ((data ?? []) as unknown as TrainingPlayer[]).map(
    hydrateTrainingPlayer
  );
  return sortTrainingPlayers(hydrated);
}

export async function getTrainingPlayersWithAttributes(): Promise<
  TrainingPlayerWithAttributes[]
> {
  const client = requireSupabase();
  let { data, error } = await client
    .from('training_players')
    .select(
      `
      ${EXTENDED_PLAYER_COLUMNS},
      attributes:training_player_attributes(${EXTENDED_ATTRIBUTE_SELECT})
    `
    )
    .order('created_at', { ascending: false });

  if (error && isMissingExtendedColumnError(error)) {
    const legacy = await client
      .from('training_players')
      .select(
        `
        ${LEGACY_PLAYER_COLUMNS},
        attributes:training_player_attributes(${EXTENDED_ATTRIBUTE_SELECT})
      `
      )
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false });
    data = legacy.data as typeof data;
    error = legacy.error;
  }

  if (error) throwTrainingError(error, 'Unable to load training players.');

  const hydrated = (
    (data ?? []) as unknown as TrainingPlayerWithAttributes[]
  ).map((player) =>
    hydrateTrainingPlayer({
      ...player,
      attributes: [...(player.attributes ?? [])].sort(
        (a, b) => a.position - b.position
      ),
    })
  );
  return sortTrainingPlayers(hydrated);
}

export async function getTrainingPlayerById(
  playerId: string
): Promise<TrainingPlayerWithAttributes | null> {
  const client = requireSupabase();
  let { data, error } = await client
    .from('training_players')
    .select(
      `
      ${EXTENDED_PLAYER_COLUMNS},
      attributes:training_player_attributes(${EXTENDED_ATTRIBUTE_SELECT})
    `
    )
    .eq('id', playerId)
    .maybeSingle();

  if (error && isMissingExtendedColumnError(error)) {
    const legacy = await client
      .from('training_players')
      .select(
        `
        ${LEGACY_PLAYER_COLUMNS},
        attributes:training_player_attributes(${EXTENDED_ATTRIBUTE_SELECT})
      `
      )
      .eq('id', playerId)
      .maybeSingle();
    data = legacy.data as typeof data;
    error = legacy.error;
  }

  if (error) throwTrainingError(error, 'Unable to load player details.');
  if (!data) return null;

  const typed = data as unknown as TrainingPlayerWithAttributes;
  return hydrateTrainingPlayer({
    ...typed,
    attributes: [...(typed.attributes ?? [])].sort(
      (a, b) => a.position - b.position
    ),
  });
}

export interface TrainingPlayerExtendedPayload {
  cardCategory?: TrainingCardCategory;
  rating?: number | string | null;
  playerPosition?: string | null;
  bannerFit?: TrainingBannerFit;
  bannerPosX?: number;
  bannerPosY?: number;
  bannerScale?: number;
}

export async function createTrainingPlayer(
  params: {
    userId: string;
    name: string;
    imageFile: File;
    bannerImageFile?: File | null;
    attributes: Array<{ iconKey: TrainingIconKey; value: number }>;
  } & TrainingPlayerExtendedPayload
): Promise<TrainingPlayerWithAttributes> {
  const client = requireSupabase();
  const trimmedName = params.name.trim();
  if (!trimmedName) {
    throw new Error('Player name is required.');
  }
  if (trimmedName.length > 80) {
    throw new Error('Player name must be 80 characters or fewer.');
  }

  const imageUrl = await uploadTrainingPlayerImage(
    params.userId,
    params.imageFile
  );

  let bannerImageUrl: string | null = null;
  if (params.bannerImageFile) {
    bannerImageUrl = await uploadTrainingPlayerBannerImage(
      params.userId,
      params.bannerImageFile
    );
  }

  const insertPayload = {
    name: trimmedName,
    image_url: imageUrl,
    banner_image_url: bannerImageUrl,
    created_by: params.userId,
    card_category: normalizeCardCategory(params.cardCategory),
    rating: normalizeTrainingRating(params.rating),
    player_position: normalizeTrainingPosition(params.playerPosition),
    banner_fit: normalizeBannerFit(params.bannerFit),
    banner_pos_x: clampBannerPosition(params.bannerPosX),
    banner_pos_y: clampBannerPosition(params.bannerPosY),
    banner_scale: clampBannerScale(params.bannerScale),
  };

  const { data: playerRow, error: playerErr } = await client
    .from('training_players')
    .insert(insertPayload)
    .select('*')
    .single();

  if (playerErr) throwTrainingError(playerErr, 'Unable to create player.');

  if (params.attributes.length > 0) {
    const rows = params.attributes.map((attr, idx) => ({
      player_id: playerRow.id,
      icon_key: attr.iconKey,
      value: Math.max(0, Math.min(99, Math.round(attr.value))),
      position: idx,
    }));

    const { error: attrErr } = await client
      .from('training_player_attributes')
      .insert(rows);

    if (attrErr) {
      throwTrainingError(attrErr, 'Unable to save player attributes.');
    }
  }

  const created = await getTrainingPlayerById(playerRow.id);
  if (!created) throw new Error('Unable to load created player.');
  return created;
}

export async function updateTrainingPlayer(
  params: {
    userId: string;
    playerId: string;
    name: string;
    imageFile?: File | null;
    existingImageUrl: string;
    bannerImageFile?: File | null;
    existingBannerImageUrl?: string | null;
    removeBannerImage?: boolean;
  } & TrainingPlayerExtendedPayload
): Promise<TrainingPlayer> {
  const client = requireSupabase();
  const trimmedName = params.name.trim();
  if (!trimmedName) {
    throw new Error('Player name is required.');
  }
  if (trimmedName.length > 80) {
    throw new Error('Player name must be 80 characters or fewer.');
  }

  let nextImageUrl = params.existingImageUrl;
  if (params.imageFile) {
    nextImageUrl = await uploadTrainingPlayerImage(
      params.userId,
      params.imageFile
    );
  }

  let nextBannerImageUrl: string | null =
    typeof params.existingBannerImageUrl === 'string' &&
    params.existingBannerImageUrl.trim()
      ? params.existingBannerImageUrl.trim()
      : null;

  if (params.bannerImageFile) {
    nextBannerImageUrl = await uploadTrainingPlayerBannerImage(
      params.userId,
      params.bannerImageFile
    );
  } else if (params.removeBannerImage) {
    nextBannerImageUrl = null;
  }

  const updatePayload = {
    name: trimmedName,
    image_url: nextImageUrl,
    banner_image_url: nextBannerImageUrl,
    card_category: normalizeCardCategory(params.cardCategory),
    rating: normalizeTrainingRating(params.rating),
    player_position: normalizeTrainingPosition(params.playerPosition),
    banner_fit: normalizeBannerFit(params.bannerFit),
    banner_pos_x: clampBannerPosition(params.bannerPosX),
    banner_pos_y: clampBannerPosition(params.bannerPosY),
    banner_scale: clampBannerScale(params.bannerScale),
  };

  const { data, error } = await client
    .from('training_players')
    .update(updatePayload)
    .eq('id', params.playerId)
    .select('*')
    .single();

  if (error) throwTrainingError(error, 'Unable to update player.');
  return hydrateTrainingPlayer(data as TrainingPlayer);
}

export async function deleteTrainingPlayer(playerId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('training_players')
    .delete()
    .eq('id', playerId);
  if (error) throwTrainingError(error, 'Unable to delete player.');
}

export async function deleteAllDemoTrainingPlayers(): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('training_players')
    .delete()
    .eq('is_demo', true);
  if (error) throwTrainingError(error, 'Unable to remove demo players.');
}

export async function addTrainingPlayerAttribute(params: {
  playerId: string;
  iconKey: TrainingIconKey;
  value: number;
  position: number;
}): Promise<TrainingPlayerAttribute> {
  const client = requireSupabase();
  const safeValue = Math.max(0, Math.min(99, Math.round(params.value)));

  const { data, error } = await client
    .from('training_player_attributes')
    .insert({
      player_id: params.playerId,
      icon_key: params.iconKey,
      value: safeValue,
      position: params.position,
    })
    .select('*')
    .single();

  if (error) throwTrainingError(error, 'Unable to add attribute.');
  return data as TrainingPlayerAttribute;
}

export async function updateTrainingPlayerAttribute(params: {
  attributeId: string;
  iconKey: TrainingIconKey;
  value: number;
  position?: number;
}): Promise<TrainingPlayerAttribute> {
  const client = requireSupabase();
  const safeValue = Math.max(0, Math.min(99, Math.round(params.value)));

  const payload: {
    icon_key: TrainingIconKey;
    value: number;
    position?: number;
  } = {
    icon_key: params.iconKey,
    value: safeValue,
  };
  if (params.position !== undefined) {
    payload.position = params.position;
  }

  const { data, error } = await client
    .from('training_player_attributes')
    .update(payload)
    .eq('id', params.attributeId)
    .select('*')
    .single();

  if (error) throwTrainingError(error, 'Unable to update attribute.');
  return data as TrainingPlayerAttribute;
}

export async function deleteTrainingPlayerAttribute(
  attributeId: string
): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('training_player_attributes')
    .delete()
    .eq('id', attributeId);
  if (error) throwTrainingError(error, 'Unable to delete attribute.');
}

export async function savePlayerDevelopmentValues(params: {
  playerId: string;
  existingAttributes: TrainingPlayerAttribute[];
  values: Record<TrainingIconKey, number>;
}): Promise<void> {
  const client = requireSupabase();
  const existingByKey = new Map<TrainingIconKey, TrainingPlayerAttribute>();
  for (const attr of params.existingAttributes) {
    if (!existingByKey.has(attr.icon_key)) {
      existingByKey.set(attr.icon_key, attr);
    }
  }

  const toInsert: Array<{
    player_id: string;
    icon_key: TrainingIconKey;
    value: number;
    position: number;
  }> = [];

  for (let idx = 0; idx < TRAINING_ICON_OPTIONS.length; idx += 1) {
    const { key } = TRAINING_ICON_OPTIONS[idx];
    const safeValue = Math.max(
      0,
      Math.min(99, Math.round(params.values[key] ?? 0))
    );
    const existing = existingByKey.get(key);
    if (existing) {
      if (existing.value !== safeValue || existing.position !== idx) {
        const { error } = await client
          .from('training_player_attributes')
          .update({ value: safeValue, position: idx })
          .eq('id', existing.id);
        if (error) {
          throwTrainingError(error, 'Unable to update development values.');
        }
      }
    } else {
      toInsert.push({
        player_id: params.playerId,
        icon_key: key,
        value: safeValue,
        position: idx,
      });
    }
  }

  if (toInsert.length > 0) {
    const { error } = await client
      .from('training_player_attributes')
      .insert(toInsert);
    if (error) {
      throwTrainingError(error, 'Unable to save development values.');
    }
  }
}

export function subscribeToTrainingUpdates(onUpdate: () => void): () => void {
  const client = supabase;
  if (!client) return () => {};

  let timer: number | null = null;
  const triggerDebounced = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      onUpdate();
    }, 300);
  };

  const channel = client
    .channel(createRealtimeChannelName('public-player-training-changes'))
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'training_players' },
      triggerDebounced
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'training_player_attributes' },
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
