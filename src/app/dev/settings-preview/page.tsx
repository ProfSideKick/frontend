import { notFound } from "next/navigation";
import { Suspense } from "react";
import SettingsPreview from "./SettingsPreview";

// Dev-only: renders the two real places where a professor picks the voice engine
// (Class Creation and the AI Settings popup) without an Auth0 login. 404 outside development.
export default function SettingsPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <Suspense fallback={<div>Loading…</div>}>
      <SettingsPreview />
    </Suspense>
  );
}
