import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ApiError, apiError, assertSameOrigin, jsonBody, requireActor } from "@/lib/api";
import { managedOrganization } from "@/services/organization.service";

export async function POST(request: Request) {
  try {
    // ── Auth ──────────────────────────────────────────────
    assertSameOrigin(request);
    const dbUser = await requireActor(["ORGANIZER"]);

    // ── Body ──────────────────────────────────────────────
    // A capa pode vir em base64, como no editor.
    const body = await jsonBody(request, 8 * 1024 * 1024);
    // O evento nasce na organização escolhida; só vale uma em que o usuário é organizador.
    const organization = (await managedOrganization(dbUser.id, typeof body.organizationId === "string" ? body.organizationId : null)).current;
    const {
      title,
      slug,
      date,
      doorsOpen,
      venue,
      address,
      city,
      state,
      coverImage,
      description,
      batches = [],
    } = body as Record<string, any>;

    // ── Validate ──────────────────────────────────────────
    if (!title || !slug || !date || !venue) {
      return NextResponse.json(
        { error: "Campos obrigatórios: title, slug, date, venue" },
        { status: 400 }
      );
    }

    // Check slug uniqueness
    const existing = await prisma.event.findUnique({ where: { slug } });
    if (existing) {
      return NextResponse.json(
        { error: `O slug "${slug}" já está em uso. Altere o nome do evento.` },
        { status: 409 }
      );
    }

    // ── Create Event + Batches in a transaction ────────────
    const event = await prisma.$transaction(async (tx) => {
      const newEvent = await tx.event.create({
        data: {
          title: title.trim(),
          slug: slug.trim(),
          date: new Date(date),
          doorsOpen: doorsOpen ? new Date(doorsOpen) : null,
          venue: venue.trim(),
          address: address?.trim() || null,
          city: city?.trim() || null,
          state: state?.trim() || null,
          coverImage: coverImage || null,
          description: description?.trim() || null,
          status: "DRAFT",
          organizerId: dbUser.id,
          organizationId: organization.id,
        },
      });

      // Create batches
      if (batches.length > 0) {
        await tx.batch.createMany({
          data: batches
            .filter(
              (b: { name?: string; price?: number; totalQty?: number }) =>
                !!b.name && b.price !== undefined && b.price >= 0 && !!b.totalQty && b.totalQty > 0
            )
            .map(
              (b: {
                name: string;
                price: number;
                totalQty: number;
                endAt?: string | null;
                sortOrder?: number;
              }) => ({
                eventId: newEvent.id,
                name: b.name.trim(),
                price: b.price,
                totalQty: b.totalQty,
                soldQty: 0,
                endAt: b.endAt ? new Date(b.endAt) : null,
                sortOrder: b.sortOrder ?? 0,
              })
            ),
        });
      }

      return newEvent;
    });

    return NextResponse.json({ event }, { status: 201 });
  } catch (err) {
    if (err instanceof ApiError) return apiError(err);
    console.error("[POST /api/painel/eventos]", err instanceof Error ? err.name : "UnknownError");
    return NextResponse.json(
      { error: "Erro interno do servidor" },
      { status: 500 }
    );
  }
}
