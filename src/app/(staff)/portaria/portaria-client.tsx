"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { get, setMany, update, del } from "idb-keyval";
import { Html5QrcodeScanner } from "html5-qrcode";
import Link from "next/link";
import { attemptId, canReplay, entryText, gateStorageKey, appendOfflineEntry, newDevice, offlineBlock, type Contingency, type GateDevice, type GateJournal, type OtherEntry, type PendingCheckin } from "@/lib/gate-offline";
import { ContingencyPanel } from "./contingency-panel";

type Event = { id: string; title: string; date: string };
type GateTicket = { id: string; qrHash: string; status: string; participantName: string; participantCpf: string; usedAt: string | null; batch: { name: string; event: { id: string; title: string } }; user: { name: string } };
type CheckinReply = { error?: string; ticket: { id: string; buyerName: string; eventName: string }; checkin?: OtherEntry };
type Scope = { eventId: string; tickets: GateTicket[]; queue: PendingCheckin[]; used: string[]; downloadedAt: string | null; contingency: boolean; loaded: boolean };
const blank = (eventId = ""): Scope => ({ eventId, tickets: [], queue: [], used: [], downloadedAt: null, contingency: false, loaded: false });
const DEVICE_KEY = "portaria:device";
// Rede ligada mas sem internet: não deixa a fila esperando uma resposta que não vem.
const TIMEOUT_MS = 5000;
// Depois de uma falha, a contingência valida direto neste aparelho por este tempo, sem esperar a rede a cada pessoa.
const DOWN_MS = 30_000;
const PROBE_MS = 15_000;
const REFRESH_MS = 3 * 60_000;
/** Falha de rede vem em inglês do navegador; as mensagens do servidor e da tela já estão prontas. */
const reason = (error: unknown, fallback: string) => error instanceof TypeError || error instanceof DOMException || error instanceof SyntaxError ? "Sem resposta do servidor. Verifique a internet e tente de novo." : error instanceof Error ? error.message : fallback;
const post = (url: string, body: object) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
const subscribeOnline = (notify: () => void) => {
  window.addEventListener("online", notify); window.addEventListener("offline", notify);
  return () => { window.removeEventListener("online", notify); window.removeEventListener("offline", notify); };
};
const field = "w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground";
const button = "rounded-lg bg-brand px-4 py-2 text-brand-fg disabled:opacity-40";

export function PortariaClient({ actorId }: { actorId: string }) {
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const [events, setEvents] = useState<Event[]>([]);
  const [scope, setScope] = useState<Scope>(blank);
  const current = useRef(scope);
  const generation = useRef(0);
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [legacyPending, setLegacyPending] = useState(false);
  const legacyBlocked = useRef(false);
  const offlineIndex = useRef<{ tickets: GateTicket[]; hashes: Map<string, GateTicket>; short: Map<string, GateTicket | null> } | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const scanner = useRef<Html5QrcodeScanner | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const [device, setDevice] = useState<GateDevice | null>(null);
  const deviceRef = useRef<GateDevice | null>(null);
  const [lease, setLease] = useState<Contingency | null>(null);
  // Muda a cada reserva, liberação ou troca de evento: uma consulta antiga não sobrescreve o estado novo.
  const leaseVersion = useRef(0);
  const attempts = useRef(new Map<string, { id: string; at: number }>());
  const downUntil = useRef(0);
  const lastSeen = useRef<{ text: string; at: number } | null>(null);
  const commit = useCallback((next: Scope) => { current.current = next; setScope(next); }, []);

  const beep = useCallback((ok: boolean) => {
    try {
      const Context = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) return;
      audio.current ??= new Context();
      void audio.current.resume();
      const oscillator = audio.current.createOscillator(), gain = audio.current.createGain();
      oscillator.type = "sine"; oscillator.frequency.value = ok ? 880 : 220;
      gain.gain.value = .15; oscillator.connect(gain); gain.connect(audio.current.destination);
      oscillator.start(); oscillator.stop(audio.current.currentTime + .18);
    } catch { /* The visible result remains available when audio is unavailable. */ }
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    fetch("/api/portaria/events", { signal: abort.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok || data.actorId !== actorId) throw new Error(data.error || "Recarregue a portaria para validar a sessão.");
      setEvents(data.events);
    }).catch(error => { if (error.name !== "AbortError") setMessage({ ok: false, text: error.message }); });
    get("portaria_pending").then(value => { legacyBlocked.current = Array.isArray(value) && value.length > 0; setLegacyPending(legacyBlocked.current); }).catch(() => { legacyBlocked.current = true; setLegacyPending(true); });
    update(DEVICE_KEY, (stored: GateDevice | undefined) => stored ?? newDevice(crypto.randomUUID())).then(() => get<GateDevice>(DEVICE_KEY))
      // Sem armazenamento, o aparelho vale só até fechar a página e não pode ser contingência.
      .catch(() => undefined).then(stored => { deviceRef.current = stored ?? newDevice(crypto.randomUUID()); setDevice(deviceRef.current); });
    return () => { abort.abort(); void scanner.current?.clear().catch(() => {}); void audio.current?.close(); };
  }, [actorId]);

  const selectEvent = async (eventId: string) => {
    if (working.current) return;
    generation.current++; leaseVersion.current++;
    const version = generation.current;
    if (scanner.current) { await scanner.current.clear().catch(() => {}); scanner.current = null; }
    setScannerOpen(false); setMessage(null); setSearch(""); setLease(null); commit(blank(eventId));
    if (!eventId) return;
    const key = gateStorageKey(actorId, eventId);
    try {
      const [tickets, journal, downloadedAt, contingency] = await Promise.all([get(key + ":tickets"), get(key + ":journal"), get(key + ":at"), get(key + ":contingency")]);
      if (version === generation.current) commit({ eventId, tickets: tickets ?? [], queue: journal?.queue ?? [], used: journal?.used ?? [], downloadedAt: downloadedAt ?? null, contingency: contingency === true, loaded: true });
    } catch { if (version === generation.current) commit({ ...blank(eventId), loaded: true }); setMessage({ ok: false, text: "O armazenamento deste aparelho está indisponível. Use a validação online." }); }
  };

  const replayPending = useCallback(async (quiet = false) => {
    const active = current.current;
    if (working.current || !navigator.onLine || !active.loaded || !active.eventId || !active.queue.some(entry => canReplay(entry, active.eventId))) return;
    working.current = true; setBusy(true);
    let queue = [...active.queue], conflicts = 0;
    try {
      for (const entry of active.queue.filter(item => canReplay(item, active.eventId))) {
        const response = await post("/api/checkin", { actorId, eventId: entry.eventId, qrHash: entry.qrHash, checkinId: entry.id, offlineAt: entry.at, deviceName: deviceRef.current?.name });
        const data = await response.json();
        if (response.ok) queue = queue.filter(item => item.id !== entry.id);
        else if (response.status === 409 || response.status === 404) { conflicts++; queue = queue.map(item => item.id === entry.id ? { ...item, state: "CONFLICT", message: data.error, other: data.checkin } : item); }
        else throw new Error(data.error || "Não foi possível enviar as entradas pendentes.");
        await update(gateStorageKey(actorId, active.eventId) + ":journal", (stored: GateJournal | undefined) => {
          const latest = stored ?? { queue: active.queue, used: active.used };
          const decided = queue.find(item => item.id === entry.id);
          queue = decided ? latest.queue.map(item => item.id === entry.id ? decided : item) : latest.queue.filter(item => item.id !== entry.id);
          return { ...latest, queue };
        });
      }
    } catch (error) { if (!quiet) setMessage({ ok: false, text: reason(error, "Falha ao enviar entradas pendentes.") }); }
    finally {
      commit({ ...current.current, queue }); working.current = false; setBusy(false);
      // Os detalhes ficam mais abaixo na tela do celular: avisa também no topo.
      if (conflicts) { beep(false); setMessage({ ok: false, text: conflicts === 1 ? "Uma entrada feita sem internet precisa de revisão. Veja os detalhes abaixo." : `${conflicts} entradas feitas sem internet precisam de revisão. Veja os detalhes abaixo.` }); }
    }
  }, [actorId, beep, commit]);

  useEffect(() => {
    if (!online || !scope.loaded) return;
    const timer = setTimeout(() => void replayPending(), 0);
    return () => clearTimeout(timer);
  }, [online, scope.eventId, scope.loaded, replayPending]);

  // Wi-Fi ligado mas sem internet não gera o evento "online" quando volta: enquanto há pendências, consulta o servidor.
  // A consulta não trava a tela; as pendências só são enviadas depois que ele responde.
  const hasPending = scope.queue.some(entry => entry.state === "PENDING");
  useEffect(() => {
    if (!online || !hasPending) return;
    const timer = setInterval(async () => {
      try {
        const response = await fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!response.ok || !response.headers.get("content-type")?.includes("json")) return;
        downUntil.current = 0;
        await replayPending(true);
      } catch { /* Continua sem conexão. */ }
    }, PROBE_MS);
    return () => clearInterval(timer);
  }, [online, hasPending, replayPending]);

  const download = useCallback(async (eventId: string) => {
    const downloaded: GateTicket[] = [];
    let cursor: string | null = null;
    do {
      const params = new URLSearchParams({ eventId });
      if (cursor) params.set("cursor", cursor);
      const response = await fetch("/api/portaria/sync?" + params);
      const data = await response.json();
      if (!response.ok || data.actorId !== actorId || data.event?.id !== eventId) throw new Error(data.error || "A sessão mudou. Recarregue a portaria.");
      downloaded.push(...data.tickets); cursor = data.nextCursor;
    } while (cursor);
    return downloaded;
  }, [actorId]);

  /** Confere no servidor quem é a contingência. Se outro aparelho assumiu, este deixa de validar sem internet. */
  const refreshLease = useCallback(async () => {
    const active = current.current, me = deviceRef.current, version = leaseVersion.current;
    if (!me || !active.loaded || !active.eventId || !navigator.onLine) return;
    try {
      const response = await fetch("/api/portaria/contingencia?" + new URLSearchParams({ eventId: active.eventId, deviceId: me.id }));
      const data = await response.json();
      if (!response.ok || data.actorId !== actorId || version !== leaseVersion.current) return;
      setLease({ holder: data.holder, canReplace: data.canReplace });
      if (data.holder?.mine || !current.current.contingency) return;
      await del(gateStorageKey(actorId, active.eventId) + ":contingency");
      if (version !== leaseVersion.current) return;
      commit({ ...current.current, contingency: false });
      setMessage({ ok: false, text: "Este aparelho não é mais a contingência do evento e não valida sem internet." });
    } catch { /* Sem resposta: vale o último estado conhecido. */ }
  }, [actorId, commit]);

  useEffect(() => {
    if (!online || !device || !scope.loaded || !scope.eventId) return;
    const timer = setTimeout(() => void refreshLease(), 0);
    return () => clearTimeout(timer);
  }, [online, device, scope.eventId, scope.loaded, refreshLease]);

  // A contingência mantém a lista fresca enquanto há internet, para conhecer as entradas dos outros aparelhos se a rede cair.
  useEffect(() => {
    if (!online || !scope.contingency || !scope.eventId) return;
    const eventId = scope.eventId, version = generation.current, key = gateStorageKey(actorId, eventId);
    const refresh = async () => {
      if (Date.now() - new Date(current.current.downloadedAt ?? 0).getTime() < REFRESH_MS / 2) return;
      try {
        const tickets = await download(eventId), at = new Date().toISOString();
        if (version !== generation.current) return;
        await setMany([[key + ":tickets", tickets], [key + ":at", at]]);
        if (version === generation.current) commit({ ...current.current, tickets, downloadedAt: at });
      } catch { /* Tenta de novo no próximo ciclo. */ }
      void refreshLease();
    };
    const first = setTimeout(() => void refresh(), 0), timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [online, scope.contingency, scope.eventId, actorId, commit, download, refreshLease]);

  const activate = async (replaceLeaseId?: string) => {
    const active = current.current, me = deviceRef.current;
    if (!me || !active.eventId || !active.loaded || working.current || !online) return;
    working.current = true; setBusy(true); leaseVersion.current++;
    try {
      const response = await post("/api/portaria/contingencia", { actorId, action: "ACQUIRE", eventId: active.eventId, deviceId: me.id, deviceName: me.name, replaceLeaseId });
      const data = await response.json();
      const state: Contingency | undefined = response.ok ? data : data.contingency;
      if (state) setLease({ holder: state.holder, canReplace: state.canReplace });
      if (!response.ok) throw new Error(data.error || "Não foi possível ativar a contingência.");
      // A lista vem depois da reserva: já inclui o que o aparelho anterior enviou. Só então a validação offline é liberada.
      const tickets = await download(active.eventId), at = new Date().toISOString(), key = gateStorageKey(actorId, active.eventId);
      await setMany([[key + ":tickets", tickets], [key + ":at", at], [key + ":contingency", true]]);
      commit({ ...current.current, tickets, downloadedAt: at, contingency: true });
      setMessage({ ok: true, text: `${me.name} é a contingência. ${tickets.length} ingressos baixados. Mantenha esta página aberta.` });
    } catch (error) { setMessage({ ok: false, text: reason(error, "Não foi possível ativar a contingência.") }); }
    finally { leaseVersion.current++; working.current = false; setBusy(false); }
  };

  const release = async () => {
    const active = current.current, me = deviceRef.current;
    if (!me || !active.eventId || working.current || !online) return;
    working.current = true; setBusy(true); leaseVersion.current++;
    const key = gateStorageKey(actorId, active.eventId);
    try {
      // Primeiro este aparelho para de validar offline; só depois a vaga fica livre para outro.
      await del(key + ":contingency");
      const journal: GateJournal | undefined = await get(key + ":journal");
      if (journal?.queue.some(entry => canReplay(entry, active.eventId))) {
        await setMany([[key + ":contingency", true]]);
        throw new Error("Há entradas sem enviar neste aparelho. Use Baixar / sincronizar antes de liberar.");
      }
      commit({ ...current.current, contingency: false });
      const response = await post("/api/portaria/contingencia", { actorId, action: "RELEASE", eventId: active.eventId, deviceId: me.id });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Não foi possível liberar a contingência.");
      setLease({ holder: data.holder, canReplace: data.canReplace });
      setMessage({ ok: true, text: "Contingência liberada. Outro aparelho já pode assumir." });
    } catch (error) { setMessage({ ok: false, text: reason(error, "Não foi possível liberar a contingência.") }); }
    finally { leaseVersion.current++; working.current = false; setBusy(false); }
  };

  const renameDevice = async (name: string) => {
    const me = deviceRef.current, clean = name.trim().replace(/\s+/g, " ").slice(0, 40);
    if (!me || !clean || clean === me.name) return;
    deviceRef.current = { ...me, name: clean }; setDevice(deviceRef.current);
    try { await update(DEVICE_KEY, () => deviceRef.current); } catch { /* O nome vale até fechar a página. */ }
    const active = current.current;
    // Os outros aparelhos veem o nome da contingência: atualiza a reserva que já é deste aparelho.
    if (active.contingency && navigator.onLine) await post("/api/portaria/contingencia", { actorId, action: "ACQUIRE", eventId: active.eventId, deviceId: me.id, deviceName: clean }).catch(() => {});
  };

  const sync = async () => {
    if (!scope.eventId || working.current || !online) return;
    await replayPending();
    if (working.current) return;
    working.current = true; setBusy(true);
    const active = current.current;
    try {
      const downloaded = await download(active.eventId);
      const at = new Date().toISOString();

      const key = gateStorageKey(actorId, active.eventId);
      await setMany([[key + ":tickets", downloaded], [key + ":at", at]]);
      const journal: GateJournal = await get(key + ":journal") ?? { queue: active.queue, used: active.used };
      commit({ ...current.current, ...journal, tickets: downloaded, downloadedAt: at });
      setMessage({ ok: true, text: `${downloaded.length} ingressos do evento baixados.` });
    } catch (error) { setMessage({ ok: false, text: reason(error, "Falha ao baixar ingressos.") }); }
    finally { working.current = false; setBusy(false); }
    void refreshLease();
  };

  const usedIds = useMemo(() => new Set(scope.used), [scope.used]);

  const processCode = async (raw: string) => {
    if (working.current || !current.current.eventId || !current.current.loaded) return;
    const hash = raw.trim();
    if (!hash) return;
    working.current = true; setBusy(true);
    const active = current.current;
    try {
      const checkinId = attemptId(attempts.current, hash, Date.now(), () => crypto.randomUUID());
      let response: Response | undefined, data = {} as CheckinReply;
      if (navigator.onLine && !(active.contingency && Date.now() < downUntil.current)) {
        // Falha interna ou resposta que não é nossa (login do Wi-Fi do local) contam como falta de conexão.
        try { response = await post("/api/checkin", { actorId, eventId: active.eventId, qrHash: hash, checkinId, deviceName: deviceRef.current?.name }); data = await response.json(); if (response.status >= 500) response = undefined; }
        catch { response = undefined; }
        downUntil.current = response ? 0 : Date.now() + DOWN_MS;
      }
      if (response) {
        attempts.current.delete(hash);
        if (!response.ok) { beep(false); setMessage({ ok: false, text: (data.error || "Ingresso recusado.") + (data.checkin ? ` ${entryText(data.checkin)}.` : "") }); return; }
        let journal: GateJournal = { queue: active.queue, used: [...new Set([...active.used, data.ticket.id])] };
        commit({ ...current.current, ...journal });
        try {
          await update(gateStorageKey(actorId, active.eventId) + ":journal", (stored: GateJournal | undefined) => {
            const latest = stored ?? journal;
            journal = { ...latest, used: [...new Set([...latest.used, data.ticket.id])] };
            return journal;
          });
        } catch { /* A confirmação do servidor continua válida sem armazenamento local. */ }
        commit({ ...current.current, ...journal }); beep(true); setMessage({ ok: true, text: `${data.ticket.buyerName} — entrada confirmada em ${data.ticket.eventName}.` }); return;
      }
      if (legacyBlocked.current) throw new Error("Há entradas de uma versão anterior para conciliar. Use a portaria conectada e solicite a revisão dessas pendências.");
      // Lê do armazenamento, e não da tela: outra aba pode ter liberado a contingência.
      const contingency = await get(gateStorageKey(actorId, active.eventId) + ":contingency") === true;
      const blocked = offlineBlock(contingency, active.downloadedAt, lease?.holder ?? null);
      if (blocked) throw new Error(blocked);
      if (offlineIndex.current?.tickets !== active.tickets) {
        const hashes = new Map(active.tickets.map(ticket => [ticket.qrHash, ticket]));
        const short = new Map<string, GateTicket | null>();
        for (const item of active.tickets) { const prefix = item.id.slice(0, 8); short.set(prefix, short.has(prefix) ? null : item); }
        offlineIndex.current = { tickets: active.tickets, hashes, short };
      }
      const lookup = offlineIndex.current;
      const ticket = hash.length === 8 ? lookup.short.get(hash.toLowerCase()) : lookup.hashes.get(hash);
      if (!ticket || ticket.batch.event.id !== active.eventId) throw new Error("Ingresso não encontrado na lista deste evento. Conecte para validar.");
      if (ticket.status !== "ACTIVE" || active.used.includes(ticket.id)) throw new Error("Ingresso já utilizado ou indisponível neste evento.");
      const entry: PendingCheckin = { id: checkinId, eventId: active.eventId, qrHash: hash, at: new Date().toISOString(), state: "PENDING", name: ticket.participantName };
      let journal: GateJournal = { queue: active.queue, used: active.used };
      await update(gateStorageKey(actorId, active.eventId) + ":journal", (stored: GateJournal | undefined) => {
        journal = appendOfflineEntry(stored ?? journal, ticket.id, entry);
        return journal;
      });
      attempts.current.delete(hash);
      commit({ ...current.current, ...journal }); beep(true); setMessage({ ok: true, text: `${ticket.participantName} — entrada registrada neste aparelho, aguardando sincronização.` });
    } catch (error) { beep(false); setMessage({ ok: false, text: reason(error, "Não foi possível validar o ingresso.") }); }
    finally { working.current = false; setBusy(false); }
  };

  // A câmera fica aberta entre renderizações: precisa da versão atual da validação.
  const processRef = useRef(processCode);
  useEffect(() => { processRef.current = processCode; });

  const startScanner = async () => {
    if (!scope.eventId || !scope.loaded || scanner.current) return;
    beep(true); setScannerOpen(true);
    const version = generation.current;
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    if (version !== generation.current) return;
    const reader = new Html5QrcodeScanner("gate-reader", { fps: 10, qrbox: 220 }, false);
    scanner.current = reader;
    reader.render(text => {
      // A câmera lê o mesmo QR várias vezes por segundo: só conta de novo depois de ele sair da frente.
      const now = Date.now(), repeated = lastSeen.current?.text === text && now - lastSeen.current.at < 2000;
      if (!repeated && working.current) return;
      lastSeen.current = { text, at: now };
      if (!repeated) void processRef.current(text);
    }, () => {});
  };

  const acknowledge = async (id: string) => {
    if (working.current) return;
    const active = current.current;
    let journal: GateJournal = { queue: active.queue, used: active.used };
    await update(gateStorageKey(actorId, active.eventId) + ":journal", (stored: GateJournal | undefined) => {
      const latest = stored ?? journal;
      journal = { ...latest, queue: latest.queue.filter(entry => entry.id !== id || entry.state !== "CONFLICT") };
      return journal;
    });
    commit({ ...current.current, ...journal });
  };
  const clearDownloaded = async () => {
    if (scope.contingency) { setMessage({ ok: false, text: "Libere a contingência antes de limpar os dados deste aparelho." }); return; }
    if (scope.queue.length || busy) { setMessage({ ok: false, text: "Revise ou sincronize as entradas pendentes antes de limpar os dados." }); return; }
    const key = gateStorageKey(actorId, scope.eventId);
    await Promise.all([del(key + ":tickets"), del(key + ":at")]); commit({ ...blank(scope.eventId), loaded: true });
  };
  const term = search.trim().toLowerCase();
  const visible = scope.tickets.filter(ticket => !term || `${ticket.participantName} ${ticket.participantCpf} ${ticket.id}`.toLowerCase().includes(term)).slice(0, 50);

  return <main className="min-h-screen bg-background text-foreground p-4 pt-8">
    <div className="mx-auto max-w-4xl space-y-5">
      <header className="flex items-center justify-between"><Link href="/ajuda#portaria" className="nav-control border border-border">Ajuda da operação</Link><h1 className="text-xl font-semibold">Portaria</h1></header>
      <div className="rounded-xl border border-border bg-card p-4 space-y-3">
        <label className="block text-sm font-medium" htmlFor="gate-event">Evento desta entrada</label>
        <select id="gate-event" className={field} value={scope.eventId} disabled={busy} onChange={event => void selectEvent(event.target.value)}>
          <option value="">Selecione o evento antes de ler ingressos</option>
          {events.map(event => <option key={event.id} value={event.id}>{event.title} — {new Date(event.date).toLocaleDateString("pt-BR")}</option>)}
        </select>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span>{online ? "Online" : "Offline"}</span>
          <button className={button} disabled={!scope.eventId || !online || busy || !scope.loaded} onClick={() => void sync()}>Baixar / sincronizar ingressos</button>
          <button className="text-muted-fg underline disabled:opacity-40" disabled={!scope.eventId || busy} onClick={() => void clearDownloaded()}>Limpar dados deste evento</button>
          <span>{scope.tickets.length} baixados · {scope.queue.length} pendências</span>
        </div>
        {scope.downloadedAt && <p className="text-xs text-muted-fg">Última lista: {new Date(scope.downloadedAt).toLocaleString("pt-BR")}</p>}
        {legacyPending && <p role="alert" className="text-sm text-error">Há entradas de uma versão anterior aguardando conciliação. O modo offline está bloqueado até a revisão.</p>}
      </div>
      {scope.eventId && scope.loaded && !online && !scope.contingency && <div role="alert" className="rounded-xl border border-error p-4 text-error">{offlineBlock(false, null, lease?.holder ?? null)}</div>}
      {message && <div role={message.ok ? "status" : "alert"} className={`rounded-xl border p-4 ${message.ok ? "border-success text-success" : "border-error text-error"}`}>{message.text}</div>}
      <section className="rounded-xl border border-border bg-card p-4 space-y-4">
        <button className={button} disabled={!scope.eventId || !scope.loaded || busy || scannerOpen} onClick={() => void startScanner()}>Iniciar câmera</button>
        {scannerOpen && <div id="gate-reader" />}
        <form className="flex gap-2" onSubmit={event => { event.preventDefault(); void processCode(code); }}>
          <input className={field} aria-label="QR ou código do ingresso" placeholder="QR ou código do ingresso" value={code} onChange={event => setCode(event.target.value)} disabled={!scope.eventId || busy} />
          <button className={button} disabled={!scope.eventId || busy || !scope.loaded}>Validar</button>
        </form>
      </section>
      {scope.eventId && scope.loaded && device && <ContingencyPanel key={scope.eventId} device={device} lease={lease} active={scope.contingency} online={online} busy={busy} pending={scope.queue.filter(entry => entry.state === "PENDING").length}
        onRename={name => void renameDevice(name)} onActivate={id => void activate(id)} onRelease={() => void release()} />}
      {scope.queue.filter(entry => entry.state === "CONFLICT").map(entry => <div key={entry.id} className="rounded-xl border border-error p-4 text-sm" role="alert">
        <p className="font-semibold">Conflito: {entry.message}</p>
        <p>Entrada sem internet: {entryText({ participantName: entry.name ?? "Participante", usedAt: entry.at, device: device ? `${device.name}, este aparelho` : "este aparelho" })}.</p>
        {entry.other && <p>Outra entrada: {entryText(entry.other)}.</p>}
        <p>Confira o caso antes de remover a pendência.</p>
        <button className="underline" disabled={busy} onClick={() => void acknowledge(entry.id)}>Confirmei a revisão</button>
      </div>)}
      <section className="space-y-3"><label className="block text-sm" htmlFor="gate-search">Buscar na lista baixada</label>
        <input id="gate-search" className={field} placeholder="Nome, CPF ou código" value={search} onChange={event => setSearch(event.target.value)} />
        {visible.map(ticket => <div key={ticket.id} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
          <div><p>{ticket.participantName}</p><p className="text-xs text-muted-fg">{ticket.batch.name} · {ticket.id.slice(0, 8).toUpperCase()}</p></div>
          {ticket.status === "USED" || usedIds.has(ticket.id) ? <span className="text-sm text-muted-fg">Utilizado</span> : <button className={button} disabled={busy} onClick={() => void processCode(ticket.qrHash)}>Dar entrada</button>}
        </div>)}
        {scope.tickets.length > 50 && <p className="text-xs text-muted-fg">Exibindo até 50 resultados. Use a busca para localizar o participante.</p>}
      </section>
    </div>
  </main>;
}
