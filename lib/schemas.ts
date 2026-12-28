import { z } from "zod";

export const STYLES = ["种草", "干货教程", "避雷测评", "清单", "情绪共鸣"] as const;
export type Style = (typeof STYLES)[number];

export const DIMENSION_KEYS = ["title", "opening", "structure", "interaction", "tags"] as const;

export const RunRequestSchema = z.object({
  draft: z.string().trim().min(10, "草稿至少 10 个字").max(3000, "草稿最多 3000 个字"),
  style: z.enum(STYLES, { message: "请选择一种风格" }).default("种草"),
});

export type RunRequest = z.infer<typeof RunRequestSchema>;

/** 诊断输出（服务端会用这个 schema 校验模型返回的 JSON） */
export const DiagnosisSchema = z.object({
  overall: z.number().min(0).max(5),
  oneLiner: z.string().trim().min(2).max(120),
  dimensions: z
    .array(
      z.object({
        key: z.string(),
        name: z.string().trim().min(1).max(20),
        score: z.number().min(1).max(5),
        comment: z.string().trim().min(1).max(120),
        refs: z.array(z.string()).default([]),
      }),
    )
    .length(5, "dimensions 必须正好 5 个"),
  issues: z
    .array(
      z.object({
        severity: z.enum(["high", "mid", "low"]),
        problem: z.string().trim().min(2).max(120),
        suggestion: z.string().trim().min(2).max(160),
        refs: z.array(z.string()).default([]),
      }),
    )
    .min(2, "issues 至少 2 条")
    .max(5, "issues 最多 5 条"),
  strengths: z.array(z.string().trim().min(1).max(80)).min(1).max(4),
});

export type Diagnosis = z.infer<typeof DiagnosisSchema>;

/** 引用来源（服务端从 DB 拼装，不用模型复述的摘录） */
export type Citation = {
  ref: string; // S1
  chunkId: number;
  noteId: number;
  title: string;
  excerpt: string; // 来自 chunk 的前 80 字
  score: number;
};

export type ToolStep = {
  index: number;
  phase: "tool" | "diagnose" | "rewrite" | "guard";
  label: string;
  status: "start" | "done" | "error";
  summary?: string;
  ms?: number;
  tokens?: { prompt: number; completion: number };
};
