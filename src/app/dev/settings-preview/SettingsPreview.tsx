"use client";

import { useSearchParams } from "next/navigation";
import ClassCreation from "@/components/sessions/ClassCreation";
import AISettings from "@/components/sessions/AISettings";

// ?view=create -> the Class Creation form (real route: /create)
// ?view=ai&session=<id> -> the AI Settings popup (real route: course > session page > "AI Settings")
export default function SettingsPreview() {
  const params = useSearchParams();
  const view = params.get("view") ?? "create";
  if (view === "ai") {
    return (
      <div className="min-h-screen bg-gray-100">
        <AISettings sessionId={params.get("session") ?? ""} onClose={() => {}} onSaved={() => {}} />
      </div>
    );
  }
  return <ClassCreation />;
}
