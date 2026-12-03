import CtaBand from "@/components/CtaBand";
import BookDirect from "@/components/home/BookDirect";
import FeaturedSuites from "@/components/home/FeaturedSuites";
import Hero from "@/components/home/Hero";
import Intro from "@/components/home/Intro";
import LocationTeaser from "@/components/home/LocationTeaser";
import Testimonials from "@/components/home/Testimonials";
import WhyStay from "@/components/home/WhyStay";
import { withLivePrices } from "@/lib/live-prices";
import { featuredSuites } from "@/lib/suites";

// Re-render at most hourly so live "from" prices stay current.
export const revalidate = 3600;

export default async function Home() {
  const featured = await withLivePrices(featuredSuites);
  return (
    <>
      <Hero />
      <Intro />
      <FeaturedSuites suites={featured} />
      <WhyStay />
      <BookDirect />
      <Testimonials />
      <LocationTeaser />
      <CtaBand />
    </>
  );
}
