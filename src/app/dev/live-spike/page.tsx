import { notFound } from "next/navigation";
import LiveSpike from "./LiveSpike";

// GPT-Live Phase 0 spike. Development only: 404 in production builds.
export default function LiveSpikePage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <LiveSpike />;
}
