-- ==============================================================================
-- WETHERSPOON PUB RACE - SUPABASE DATABASE SCHEMA
-- ==============================================================================
-- Description:
--   PostgreSQL schema enabling real-time multiplayer synchronization for the
--   Wetherspoon Pub Race web application.
--
-- Security Model:
--   Designed for friendly / trusted group play using Supabase Anonymous (`anon`)
--   access keys. Row Level Security (RLS) policies enforce valid player IDs,
--   valid vote types, and prevent self-voting.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Table: pub_claims
-- Stores pub visit claims made by players.
-- ------------------------------------------------------------------------------
create table if not exists public.pub_claims (
  pub_id text primary key,
  player_id text not null check (player_id in ('daniel', 'stefano', 'nicola')),
  claimed_at timestamptz not null default now(),
  proof_photo_path text,
  proof_photo_url text,
  proof_uploaded_at timestamptz
);

-- Add proof-photo columns when migrating an existing database
alter table public.pub_claims
  add column if not exists proof_photo_path text,
  add column if not exists proof_photo_url text,
  add column if not exists proof_uploaded_at timestamptz;

-- Index on player_id for fast filtering and score calculation
create index if not exists pub_claims_player_id_idx
  on public.pub_claims (player_id);

-- Index on proof upload time for fast notification checks
create index if not exists pub_claims_proof_uploaded_at_idx
  on public.pub_claims (proof_uploaded_at);

-- Enable Row Level Security
alter table public.pub_claims enable row level security;

-- Drop existing policies to allow idempotent re-execution
drop policy if exists "pub_claims_select_public" on public.pub_claims;
drop policy if exists "pub_claims_insert_public" on public.pub_claims;
drop policy if exists "pub_claims_delete_public" on public.pub_claims;

-- Allow anonymous read access to all claims
create policy "pub_claims_select_public"
  on public.pub_claims
  for select
  to anon
  using (true);

-- Allow anonymous inserts restricted to valid player IDs and a Supabase Storage proof path
create policy "pub_claims_insert_public"
  on public.pub_claims
  for insert
  to anon
  with check (
    player_id in ('daniel', 'stefano', 'nicola')
    and proof_photo_path is not null
    and length(trim(proof_photo_path)) > 0
  );

-- Allow anonymous deletion of claims (e.g., player unclaims or consensus rejects)
create policy "pub_claims_delete_public"
  on public.pub_claims
  for delete
  to anon
  using (true);

-- ------------------------------------------------------------------------------
-- 2. Storage Bucket: pub-visit-proofs
-- Stores visit proof photos uploaded before a pub claim is inserted.
-- ------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'pub-visit-proofs',
  'pub-visit-proofs',
  true,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']::text[]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "pub_visit_proofs_select_public" on storage.objects;
drop policy if exists "pub_visit_proofs_insert_public" on storage.objects;
drop policy if exists "pub_visit_proofs_update_public" on storage.objects;
drop policy if exists "pub_visit_proofs_delete_public" on storage.objects;

-- Anyone with the anon key can read proof photos in this friendly-group app.
create policy "pub_visit_proofs_select_public"
  on storage.objects
  for select
  to anon
  using (bucket_id = 'pub-visit-proofs');

-- Anonymous uploads are limited to known player top-level folders.
create policy "pub_visit_proofs_insert_public"
  on storage.objects
  for insert
  to anon
  with check (
    bucket_id = 'pub-visit-proofs'
    and (storage.foldername(name))[1] in ('daniel', 'stefano', 'nicola')
  );

create policy "pub_visit_proofs_update_public"
  on storage.objects
  for update
  to anon
  using (
    bucket_id = 'pub-visit-proofs'
    and (storage.foldername(name))[1] in ('daniel', 'stefano', 'nicola')
  )
  with check (
    bucket_id = 'pub-visit-proofs'
    and (storage.foldername(name))[1] in ('daniel', 'stefano', 'nicola')
  );

create policy "pub_visit_proofs_delete_public"
  on storage.objects
  for delete
  to anon
  using (
    bucket_id = 'pub-visit-proofs'
    and (storage.foldername(name))[1] in ('daniel', 'stefano', 'nicola')
  );

-- ------------------------------------------------------------------------------
-- 3. Table: pub_claim_votes
-- Stores peer validation votes ('approve' or 'reject') cast by other players.
-- ------------------------------------------------------------------------------
create table if not exists public.pub_claim_votes (
  pub_id text not null references public.pub_claims(pub_id) on delete cascade,
  voter_id text not null check (voter_id in ('daniel', 'stefano', 'nicola')),
  vote text not null check (vote in ('approve', 'reject')),
  voted_at timestamptz not null default now(),
  primary key (pub_id, voter_id)
);

-- Index on pub_id for fast aggregation of votes per pub
create index if not exists pub_claim_votes_pub_id_idx
  on public.pub_claim_votes (pub_id);

-- ------------------------------------------------------------------------------
-- 4. Trigger Function: Reject Self-Voting
-- Prevents a player from voting on their own pub claim.
-- ------------------------------------------------------------------------------
create or replace function public.pub_claim_votes_reject_self_vote()
returns trigger
language plpgsql
as $$
begin
  if exists (
    select 1
    from public.pub_claims claim
    where claim.pub_id = new.pub_id
      and claim.player_id = new.voter_id
  ) then
    raise exception 'A player cannot vote on their own claim';
  end if;

  return new;
end;
$$;

drop trigger if exists pub_claim_votes_reject_self_vote_trigger
  on public.pub_claim_votes;

create trigger pub_claim_votes_reject_self_vote_trigger
  before insert or update on public.pub_claim_votes
  for each row
  execute function public.pub_claim_votes_reject_self_vote();

-- Enable Row Level Security on votes table
alter table public.pub_claim_votes enable row level security;

-- Drop existing vote policies
drop policy if exists "pub_claim_votes_select_public" on public.pub_claim_votes;
drop policy if exists "pub_claim_votes_insert_public" on public.pub_claim_votes;
drop policy if exists "pub_claim_votes_update_public" on public.pub_claim_votes;
drop policy if exists "pub_claim_votes_delete_public" on public.pub_claim_votes;

-- Allow anonymous read access to all votes
create policy "pub_claim_votes_select_public"
  on public.pub_claim_votes
  for select
  to anon
  using (true);

-- Allow anonymous inserts of votes only if voter is not the claimant
create policy "pub_claim_votes_insert_public"
  on public.pub_claim_votes
  for insert
  to anon
  with check (
    voter_id in ('daniel', 'stefano', 'nicola')
    and vote in ('approve', 'reject')
    and exists (
      select 1
      from public.pub_claims claim
      where claim.pub_id = pub_claim_votes.pub_id
        and claim.player_id <> pub_claim_votes.voter_id
    )
  );

-- Allow anonymous updates of votes (e.g. changing from reject to approve)
create policy "pub_claim_votes_update_public"
  on public.pub_claim_votes
  for update
  to anon
  using (true)
  with check (
    voter_id in ('daniel', 'stefano', 'nicola')
    and vote in ('approve', 'reject')
    and exists (
      select 1
      from public.pub_claims claim
      where claim.pub_id = pub_claim_votes.pub_id
        and claim.player_id <> pub_claim_votes.voter_id
    )
  );

-- Note: No direct delete policy for anonymous role on pub_claim_votes;
-- votes are automatically deleted in cascade when a pub_claim record is deleted.
