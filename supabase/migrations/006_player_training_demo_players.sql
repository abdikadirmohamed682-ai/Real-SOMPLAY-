-- SOMPLAY Temporary Demo Players Seed (Player Training)
-- Prerequisite: execute supabase/migrations/005_player_training.sql first.
-- Safe & idempotent: completes any missing temporary demo players (is_demo = true)
-- and ensures all 10 fixed development attributes exist for each demo player,
-- without creating duplicates and without modifying or deleting real players.
--
-- To remove all temporary demo players later without affecting real players:
--   delete from public.training_players where is_demo = true;

insert into public.training_players (id, name, image_url, sort_order, is_demo)
select v.id, v.name, v.image_url, v.sort_order, true
from (
  values
    (
      '11111111-1111-4111-8111-000000000001'::uuid,
      'Mateo Silva',
      '/assets/demo-players/striker.jpg',
      1
    ),
    (
      '11111111-1111-4111-8111-000000000002'::uuid,
      'Lucas Bernard',
      '/assets/demo-players/midfielder.jpg',
      2
    ),
    (
      '11111111-1111-4111-8111-000000000003'::uuid,
      'Kofi Mensah',
      '/assets/demo-players/defender.jpg',
      3
    ),
    (
      '11111111-1111-4111-8111-000000000004'::uuid,
      'Jonas Lindqvist',
      '/assets/demo-players/goalkeeper.jpg',
      4
    )
) as v(id, name, image_url, sort_order)
where not exists (
  select 1
  from public.training_players p
  where p.id = v.id
     or (p.is_demo = true and p.name = v.name)
)
on conflict (id) do nothing;

insert into public.training_player_attributes (player_id, icon_key, value, position)
select v.player_id, v.icon_key, v.value, v.position
from (
  values
    -- 1. Mateo Silva (Forward — all 10 permanent icons)
    ('11111111-1111-4111-8111-000000000001'::uuid, 'shooting', 10, 0),
    ('11111111-1111-4111-8111-000000000001'::uuid, 'passing', 7, 1),
    ('11111111-1111-4111-8111-000000000001'::uuid, 'dribbling', 9, 2),
    ('11111111-1111-4111-8111-000000000001'::uuid, 'dexterity', 9, 3),
    ('11111111-1111-4111-8111-000000000001'::uuid, 'lower_body', 8, 4),
    ('11111111-1111-4111-8111-000000000001'::uuid, 'aerial', 7, 5),
    ('11111111-1111-4111-8111-000000000001'::uuid, 'defending', 4, 6),
    ('11111111-1111-4111-8111-000000000001'::uuid, 'gk1', 1, 7),
    ('11111111-1111-4111-8111-000000000001'::uuid, 'gk2', 1, 8),
    ('11111111-1111-4111-8111-000000000001'::uuid, 'gk3', 1, 9),

    -- 2. Lucas Bernard (Midfielder — all 10 permanent icons)
    ('11111111-1111-4111-8111-000000000002'::uuid, 'shooting', 9, 0),
    ('11111111-1111-4111-8111-000000000002'::uuid, 'passing', 8, 1),
    ('11111111-1111-4111-8111-000000000002'::uuid, 'dribbling', 9, 2),
    ('11111111-1111-4111-8111-000000000002'::uuid, 'dexterity', 9, 3),
    ('11111111-1111-4111-8111-000000000002'::uuid, 'lower_body', 10, 4),
    ('11111111-1111-4111-8111-000000000002'::uuid, 'aerial', 9, 5),
    ('11111111-1111-4111-8111-000000000002'::uuid, 'defending', 8, 6),
    ('11111111-1111-4111-8111-000000000002'::uuid, 'gk1', 8, 7),
    ('11111111-1111-4111-8111-000000000002'::uuid, 'gk2', 8, 8),
    ('11111111-1111-4111-8111-000000000002'::uuid, 'gk3', 8, 9),

    -- 3. Kofi Mensah (Defender — all 10 permanent icons)
    ('11111111-1111-4111-8111-000000000003'::uuid, 'shooting', 4, 0),
    ('11111111-1111-4111-8111-000000000003'::uuid, 'passing', 7, 1),
    ('11111111-1111-4111-8111-000000000003'::uuid, 'dribbling', 5, 2),
    ('11111111-1111-4111-8111-000000000003'::uuid, 'dexterity', 6, 3),
    ('11111111-1111-4111-8111-000000000003'::uuid, 'lower_body', 8, 4),
    ('11111111-1111-4111-8111-000000000003'::uuid, 'aerial', 9, 5),
    ('11111111-1111-4111-8111-000000000003'::uuid, 'defending', 11, 6),
    ('11111111-1111-4111-8111-000000000003'::uuid, 'gk1', 2, 7),
    ('11111111-1111-4111-8111-000000000003'::uuid, 'gk2', 2, 8),
    ('11111111-1111-4111-8111-000000000003'::uuid, 'gk3', 2, 9),

    -- 4. Jonas Lindqvist (Goalkeeper — all 10 permanent icons)
    ('11111111-1111-4111-8111-000000000004'::uuid, 'shooting', 1, 0),
    ('11111111-1111-4111-8111-000000000004'::uuid, 'passing', 6, 1),
    ('11111111-1111-4111-8111-000000000004'::uuid, 'dribbling', 3, 2),
    ('11111111-1111-4111-8111-000000000004'::uuid, 'dexterity', 5, 3),
    ('11111111-1111-4111-8111-000000000004'::uuid, 'lower_body', 5, 4),
    ('11111111-1111-4111-8111-000000000004'::uuid, 'aerial', 7, 5),
    ('11111111-1111-4111-8111-000000000004'::uuid, 'defending', 4, 6),
    ('11111111-1111-4111-8111-000000000004'::uuid, 'gk1', 9, 7),
    ('11111111-1111-4111-8111-000000000004'::uuid, 'gk2', 9, 8),
    ('11111111-1111-4111-8111-000000000004'::uuid, 'gk3', 8, 9)
) as v(player_id, icon_key, value, position)
where exists (
  select 1
  from public.training_players tp
  where tp.id = v.player_id
    and tp.is_demo = true
)
and not exists (
  select 1
  from public.training_player_attributes a
  where a.player_id = v.player_id
    and a.icon_key = v.icon_key
);
