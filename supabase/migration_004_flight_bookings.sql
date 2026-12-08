-- Migration 004: real flight bookings (Razorpay payment + Duffel ticket). Additive only; safe to re-run.
-- Run this once in Supabase → SQL Editor.
create table if not exists public.flight_bookings (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null default auth.uid() references auth.users (id) on delete cascade,
  status               text not null default 'pending'
                       check (status in ('pending', 'paid', 'ticketed', 'failed', 'refunded')),
  offer_id             text not null check (char_length(offer_id) <= 80),
  route                text check (char_length(route) <= 120),
  amount_inr           numeric(12,2) not null check (amount_inr > 0),
  offer_amount         numeric(12,2) not null,
  offer_currency       text not null check (char_length(offer_currency) = 3),
  passengers           jsonb not null default '[]'::jsonb,
  contact              jsonb not null default '{}'::jsonb,
  razorpay_order_id    text unique,
  razorpay_payment_id  text,
  duffel_order_id      text,
  pnr                  text,
  itinerary            jsonb,
  error                text check (char_length(error) <= 500),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists flight_bookings_user_idx on public.flight_bookings (user_id, created_at desc);

alter table public.flight_bookings enable row level security;
-- Each person sees and updates only their own bookings. The amount charged and the flight booked
-- are always re-read from Razorpay on the server, so editing a row cannot change what gets ticketed.
drop policy if exists "own flight bookings" on public.flight_bookings;
create policy "own flight bookings" on public.flight_bookings
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
