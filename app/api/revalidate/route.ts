import { revalidatePath, revalidateTag } from "next/cache";

// Forces an immediate refresh of both admin-panel content and Hostaway data,
// instead of waiting for the hourly ISR/fetch-cache cycle. Triggered by the
// "Refresh site" button in the admin panel, using the same per-site API key
// already issued for the public CMS API.
export async function POST(request: Request) {
  const apiKey = request.headers.get("x-api-key");
  if (!apiKey || apiKey !== process.env.ADMIN_PANEL_API_KEY) {
    return new Response("Unauthorized", { status: 401 });
  }

  revalidatePath("/", "layout");
  // Called from a Route Handler, not a Server Action, so there's no `updateTag` to fall
  // back on — `{ expire: 0 }` is Next's documented way to force immediate (non-stale) invalidation here.
  revalidateTag("hostaway", { expire: 0 });

  return Response.json({ ok: true });
}
