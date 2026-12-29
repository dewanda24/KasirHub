import { IS_SUPABASE_CONFIGURED } from "@/lib/supabase/config";
import { localRepo } from "./local-repo";
import { supabaseRepo } from "./supabase-repo";
import { dataRepo } from "./data-repo";

export type DataMode = "demo" | "supabase";

export function getActiveMode(): DataMode {
  return IS_SUPABASE_CONFIGURED ? "supabase" : "demo";
}

export { localRepo, supabaseRepo, dataRepo };
