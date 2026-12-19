import { prisma } from "@/lib/prisma";
import { displayableImage } from "@/lib/images";
import { unstable_cache } from "next/cache";

// Separação de Backend: Função que busca eventos com cache do Next.js
export const getPublishedEvents = unstable_cache(
  async () => {
    const events = await prisma.event.findMany({
      // Organização em análise ou suspensa não aparece no catálogo.
      where: { status: "PUBLISHED", date: { gte: new Date() }, organization: { status: "ACTIVE" } },
      orderBy: { date: "asc" },
      select: { id: true, slug: true, title: true, venue: true, city: true, date: true, coverImage: true,
        batches: { select: { price: true, soldQty: true, totalQty: true, startAt: true, endAt: true } } },
    });
    return events.map(event => ({ ...event, coverImage: displayableImage(event.coverImage), date: event.date.toISOString(), batches: event.batches.map(batch => ({ ...batch,
      price: Number(batch.price), startAt: batch.startAt?.toISOString() ?? null, endAt: batch.endAt?.toISOString() ?? null,
    })) }));
  },
  ["published-events-v2"],
  { revalidate: 30, tags: ["events"] } // Revalida a cada 30 segundos
);

// Busca evento único pelo slug com cache
export const getEventBySlug = unstable_cache(
  async (slug: string) => {
    try {
      const event = await prisma.event.findUnique({
        where: { slug },
        include: {
          batches: {
            orderBy: { sortOrder: "asc" },
          },
          organizer: {
            select: { name: true },
          },
          organization: {
            select: { status: true },
          },
        },
      });
      return event && { ...event, coverImage: displayableImage(event.coverImage) };
    } catch (error) {
      console.error("Error fetching event by slug:", error);
      return null;
    }
  },
  ["event-details"],
  { revalidate: 60, tags: ["event-details"] }
);

export async function getAllEventSlugs() {
  try {
    const events = await prisma.event.findMany({
      select: { slug: true },
      where: { status: "PUBLISHED" }
    });
    return events;
  } catch (error) {
    return [];
  }
}

export const getEventAttendees = unstable_cache(
  // A resposta vai para uma página pública: só o que a tela mostra (primeiro nome, nickname e foto).
  async (eventId: string) => {
    try {
      const tickets = await prisma.ticket.findMany({
        where: {
          batch: { eventId },
          status: { in: ["ACTIVE", "USED"] },
          user: { hideFromAttendees: false },
        },
        select: {
          user: {
            select: {
              name: true,
              nickname: true,
              avatarUrl: true,
            },
          },
        },
        distinct: ["userId"],
      });

      return tickets.map(({ user }) => ({ firstName: user.name.trim().split(/\s+/)[0] || "Participante", nickname: user.nickname, avatarUrl: displayableImage(user.avatarUrl) }));
    } catch (error) {
      console.error("Error fetching event attendees:", error);
      return [];
    }
  },
  ["event-attendees-v2"],
  { revalidate: 60, tags: ["event-attendees"] }
);
