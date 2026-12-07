import { supabase } from "./_client";
import type { PlanCopyOverride } from "../lib/planCopy";

/** The agent's marketing-plan wording override (only the fields that differ from
 *  the standard), or null. Operators can read any managed agent's row. */
export async function getPlanCopy(agentId: string): Promise<PlanCopyOverride | null> {
  const { data, error } = await supabase
    .from("agent_profiles")
    .select("plan_copy")
    .eq("agent_id", agentId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.plan_copy as PlanCopyOverride) ?? null;
}

/** Save the override. Operators only — the RPC checks is_operator(). Pass {} to
 *  reset the agent back to the standard wording. */
export async function savePlanCopy(agentId: string, copy: PlanCopyOverride): Promise<void> {
  const { error } = await supabase.rpc("set_plan_copy", { p_agent: agentId, p_copy: copy });
  if (error) throw new Error(error.message);
}
