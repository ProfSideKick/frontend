import React, { Suspense } from "react";
import { notFound } from "next/navigation";
import { TranscriptProvider } from "@/contexts/TranscriptContext";
import { EventProvider } from "@/contexts/EventContext";
import TeachingRunWrapper from "@/app/(dashboard)/courses/[courseId]/sessions/[sessionId]/run/[sessionRunId]/TeachingRunWrapper";
import { config } from "@/lib/config";

// Dev-only copy of the real run page (courses/[courseId]/sessions/[sessionId]/run/[sessionRunId]),
// reachable without an Auth0 login so a local test class (guest run, open with ?shared=true)
// can exercise the real TeachingRunWrapper + TeachingInterface. 404 outside development.
export default async function DevClassPage({ params }: { params: Promise<{ sessionId: string; sessionRunId: string }> }) {
  if (process.env.NODE_ENV !== "development") notFound();
  const { sessionId, sessionRunId } = await params;
  const response = await fetch(config.getApiUrl(`/api/sessions/${sessionId}/run/${sessionRunId}`), { cache: "no-store" });
  if (!response.ok) notFound();
  const sessionRunDetails = await response.json();

  return (
    <Suspense fallback={<div>Loading teaching session...</div>}>
      <TranscriptProvider>
        <EventProvider>
          <TeachingRunWrapper sessionRunDetails={sessionRunDetails} courseId="dev" sessionId={sessionId} />
        </EventProvider>
      </TranscriptProvider>
    </Suspense>
  );
}
