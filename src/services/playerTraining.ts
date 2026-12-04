import {
  createRealtimeChannelName,
  requireSupabase,
  supabase,
} from '../lib/supabase';
import type {
  TrainingIconKey,
  TrainingPlayer,
  TrainingPlayerAttribute,
  TrainingPlayerWithAttributes,
} from '../types/database';
import { uploadTrainingPlayerImage } from './storage';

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

    if (code === 'PGRST205' || msg.includes('training_players')) {
      return `Database table missing (${code || 'schema'}): ${msg || 'public.training_players not found'}. Run supabase/migrations/005_player_training.sql in Supabase SQL Editor.`;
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

export async function getTrainingPlayers(): Promise<TrainingPlayer[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('training_players')
    .select(
      'id, name, image_url, sort_order, is_demo, created_by, created_at, updated_at'
    )
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: false });

  if (error) throwTrainingError(error, 'Unable to load training players.');
  return (data ?? []) as TrainingPlayer[];
}

export async function getTrainingPlayersWithAttributes(): Promise<
  TrainingPlayerWithAttributes[]
> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('training_players')
    .select(
      `
      id,
      name,
      image_url,
      sort_order,
      is_demo,
      created_by,
      created_at,
      updated_at,
      attributes:training_player_attributes(
        id,
        player_id,
        icon_key,
        value,
        position,
        created_at,
        updated_at
      )
    `
    )
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: false });

  if (error) throwTrainingError(error, 'Unable to load training players.');

  return ((data ?? []) as unknown as TrainingPlayerWithAttributes[]).map(
    (player) => ({
      ...player,
      attributes: [...(player.attributes ?? [])].sort(
        (a, b) => a.position - b.position
      ),
    })
  );
}

export async function getTrainingPlayerById(
  playerId: string
): Promise<TrainingPlayerWithAttributes | null> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('training_players')
    .select(
      `
      id,
      name,
      image_url,
      sort_order,
      is_demo,
      created_by,
      created_at,
      updated_at,
      attributes:training_player_attributes(
        id,
        player_id,
        icon_key,
        value,
        position,
        created_at,
        updated_at
      )
    `
    )
    .eq('id', playerId)
    .maybeSingle();

  if (error) throwTrainingError(error, 'Unable to load player details.');
  if (!data) return null;

  const typed = data as unknown as TrainingPlayerWithAttributes;
  return {
    ...typed,
    attributes: [...(typed.attributes ?? [])].sort(
      (a, b) => a.position - b.position
    ),
  };
}

export async function createTrainingPlayer(params: {
  userId: string;
  name: string;
  imageFile: File;
  attributes: Array<{ iconKey: TrainingIconKey; value: number }>;
}): Promise<TrainingPlayerWithAttributes> {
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

  const { data: playerRow, error: playerErr } = await client
    .from('training_players')
    .insert({
      name: trimmedName,
      image_url: imageUrl,
      created_by: params.userId,
    })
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

export async function updateTrainingPlayer(params: {
  userId: string;
  playerId: string;
  name: string;
  imageFile?: File | null;
  existingImageUrl: string;
}): Promise<TrainingPlayer> {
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

  const { data, error } = await client
    .from('training_players')
    .update({
      name: trimmedName,
      image_url: nextImageUrl,
    })
    .eq('id', params.playerId)
    .select('*')
    .single();

  if (error) throwTrainingError(error, 'Unable to update player.');
  return data as TrainingPlayer;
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
