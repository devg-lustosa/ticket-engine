-- TE-13: um único aparelho por evento valida entradas sem internet.

-- Identificador da leitura (evita conflito falso quando a resposta se perde) e aparelho que registrou a entrada.
ALTER TABLE "tickets" ADD COLUMN "checkin_id" TEXT, ADD COLUMN "checked_device" TEXT;

-- A chave primária é o evento: o banco não deixa existir um segundo aparelho de contingência.
CREATE TABLE "gate_contingencies" (
    "event_id" TEXT NOT NULL,
    "lease_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "device_name" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "acquired_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gate_contingencies_pkey" PRIMARY KEY ("event_id")
);

CREATE INDEX "gate_contingencies_user_id_idx" ON "gate_contingencies"("user_id");

ALTER TABLE "gate_contingencies" ADD CONSTRAINT "gate_contingencies_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "gate_contingencies" ADD CONSTRAINT "gate_contingencies_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "gate_contingencies" ENABLE ROW LEVEL SECURITY;
