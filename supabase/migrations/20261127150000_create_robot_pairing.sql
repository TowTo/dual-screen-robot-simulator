-- 局域网直连的房间号信令表：只暂存一次 SDP，配对成功立即删除，5 分钟过期。
create table if not exists robot_pairing (
  room text not null,
  role text not null check (role in ('host', 'guest')),
  payload text not null,
  updated_at timestamptz not null default now(),
  primary key (room, role)
);

alter table robot_pairing enable row level security;

drop policy if exists "pairing readable by room" on robot_pairing;
create policy "pairing readable by room" on robot_pairing
  for select to anon, authenticated using (true);

drop policy if exists "pairing created by room" on robot_pairing;
create policy "pairing created by room" on robot_pairing
  for insert to anon, authenticated
  with check (char_length(room) = 4 and char_length(payload) < 4096);

drop policy if exists "pairing refreshed by room" on robot_pairing;
create policy "pairing refreshed by room" on robot_pairing
  for update to anon, authenticated
  using (true)
  with check (char_length(room) = 4 and char_length(payload) < 4096);

drop policy if exists "pairing cleared by room" on robot_pairing;
create policy "pairing cleared by room" on robot_pairing
  for delete to anon, authenticated using (true);

create index if not exists robot_pairing_updated_at_idx on robot_pairing (updated_at desc);
