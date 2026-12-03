import CtaBand from "@/components/CtaBand";
import BookDirect from "@/components/home/BookDirect";
import FeaturedSuites from "@/components/home/FeaturedSuites";
import Hero from "@/components/home/Hero";
import Intro from "@/components/home/Intro";
import LocationTeaser from "@/components/home/LocationTeaser";
import Testimonials from "@/components/home/Testimonials";
import WhyStay from "@/components/home/WhyStay";
import { getSuites, getTestimonials, liveVersions, reviewSummary } from "@/lib/live-suites";
import { defaultPolicy, policyKey, policySummary } from "@/lib/cancellation";
import { featuredSuites } from "@/lib/suites";

// Re-render at most hourly so live Hostaway data (prices, photos, reviews) stays current.
export const revalidate = 3600;

export default async function Home() {
  const [all, testimonials] = await Promise.all([getSuites(), getTestimonials()]);
  const featured = await liveVersions(featuredSuites);
  const reviews = reviewSummary(all);
  // The policy most suites use, for the book-direct note.
  const counts = new Map<string, number>();
  for (const s of all) counts.set(policyKey(s.cancellation ?? defaultPolicy), (counts.get(policyKey(s.cancellation ?? defaultPolicy)) ?? 0) + 1);
  const common = all.find((s) => policyKey(s.cancellation ?? defaultPolicy) === [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]);
  return (
    <>
      <Hero reviews={reviews} />
      <Intro />
      <FeaturedSuites suites={featured} />
      <WhyStay />
      <BookDirect cancellation={policySummary(common?.cancellation)} />
      <Testimonials testimonials={testimonials} reviews={reviews} />
      <LocationTeaser />
      <CtaBand />
    </>
  );
}
