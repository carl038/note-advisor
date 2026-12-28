-- ============================================================
-- 笔记参谋 note-advisor · 数据库结构（Postgres + pgvector）
-- 执行方式：npm run db:init （读取 .env.local 的 DIRECT_URL）
-- 幂等：可重复执行
-- ============================================================

create extension if not exists vector;

-- 笔记库：创作者自己的「爆款笔记」素材
create table if not exists notes (
  id          bigserial primary key,
  title       text not null,
  body        text not null,
  category    text not null default '其他',
  tags        text[] not null default '{}',
  status      text not null default 'pending',   -- pending | ready | failed
  chunk_count int  not null default 0,
  created_at  timestamptz not null default now()
);

-- 分块：embedding 维度固定 1024（BAAI/bge-m3），换模型必须重建
create table if not exists chunks (
  id         bigserial primary key,
  note_id    bigint not null references notes(id) on delete cascade,
  idx        int  not null,
  content    text not null,
  embedding  vector(1024) not null,
  unique (note_id, idx)
);

create index if not exists chunks_embedding_hnsw
  on chunks using hnsw (embedding vector_cosine_ops);

-- 一次工作台运行的完整记录（SSE 结束后落库）
create table if not exists runs (
  id                bigserial primary key,
  draft             text not null,
  style             text not null,
  status            text not null default 'running',  -- running | done | degraded | failed
  steps             jsonb not null default '[]',
  diagnosis         jsonb,
  rewrite_md        text,
  citations         jsonb not null default '[]',      -- [{ref, chunkId, noteId, title, excerpt, score}]
  risk_hits         jsonb not null default '[]',
  degraded          boolean not null default false,
  model             text,
  prompt_tokens     int default 0,
  completion_tokens int default 0,
  cost_cny          numeric(10,4) default 0,
  latency_ms        int default 0,
  error             text,
  created_at        timestamptz not null default now()
);

create index if not exists runs_created_at_idx on runs (created_at desc);

-- 兼容已建库：D2 后校验结果落库（幂等）
alter table runs add column if not exists guard_warnings jsonb not null default '[]';
alter table runs add column if not exists format_pass boolean;
