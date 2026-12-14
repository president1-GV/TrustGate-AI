/**
 * TrustGate AI — Honest Empty Fallback State Helpers
 *
 * Strictly enforces real-data integrity: no fabricated 143-case baselines,
 * hardcoded stats, or decommissioned external URLs are returned in live mode.
 */

import type {
  CaseRow,
  DashboardSummary,
  ReportRow,
  DocumentTypeStat,
  DailyScreeningPoint,
  DailyAlertPoint,
  RiskDistributionPoint,
  StatusFlowStat,
} from "./db";

export interface SnapshotCaseItem {
  id: string;
  case_code: string;
  document_type: string;
  country_code: string | null;
  risk_level: "LOW" | "MEDIUM" | "HIGH";
  status: "CLEARED" | "UNDER_REVIEW" | "FLAGGED" | "ESCALATED";
  risk_score: number;
  processing_time_ms: number;
  created_at: string;
  image_url: string;
}

export const AUTHORITATIVE_CASES_SNAPSHOT: SnapshotCaseItem[] = [];

export const AUTHORITATIVE_REPORTS_SNAPSHOT: ReportRow[] = [];

export function getAuthoritativeDashboardSummary(): DashboardSummary {
  const recentCases: CaseRow[] = [];
  const documentTypes: DocumentTypeStat[] = [];
  const dailyScreeningVolume: DailyScreeningPoint[] = [];
  const dailyAlertTrends: DailyAlertPoint[] = [];
  const riskDistribution: RiskDistributionPoint[] = [
    { name: "Low Risk", value: 0, percentage: 0, color: "#10B981" },
    { name: "Medium Risk", value: 0, percentage: 0, color: "#F59E0B" },
    { name: "High Risk", value: 0, percentage: 0, color: "#EF4444" },
  ];
  const statusFlow: StatusFlowStat[] = [
    { status: "CLEARED", label: "Cleared", count: 0, percentage: 0, color: "#34D399" },
    { status: "UNDER_REVIEW", label: "Under Review", count: 0, percentage: 0, color: "#38BDF8" },
    { status: "FLAGGED", label: "Flagged", count: 0, percentage: 0, color: "#FBBF24" },
    { status: "ESCALATED", label: "Escalated", count: 0, percentage: 0, color: "#F87171" },
  ];

  return {
    totalCases: 0,
    todayCases: 0,
    highRiskCount: 0,
    mediumRiskCount: 0,
    lowRiskCount: 0,
    flaggedCount: 0,
    clearedCount: 0,
    escalatedCount: 0,
    underReviewCount: 0,
    avgProcessingTimeMs: 0,
    avgAiConfidencePct: 0,
    recentCases,
    documentTypes,
    dailyScreeningVolume,
    dailyAlertTrends,
    riskDistribution,
    statusFlow,
  };
}
