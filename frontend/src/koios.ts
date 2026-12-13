import type { UTxO } from "@meshsdk/core";
import { NETWORK, KOIOS_API_KEY } from "./config";

const BASE = `https://${NETWORK}.koios.rest/api/v1`;

function headers(): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (KOIOS_API_KEY) h.Authorization = `Bearer ${KOIOS_API_KEY}`;
  return h;
}

async function post(endpoint: string, body: unknown): Promise<any> {
  const resp = await fetch(`${BASE}${endpoint}`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw new Error(`Koios ${endpoint}: ${resp.status}`);
  return resp.json();
}

async function get(endpoint: string): Promise<any> {
  const h = headers();
  delete h["Content-Type"];
  const resp = await fetch(`${BASE}${endpoint}`, { headers: h });
  if (!resp.ok) throw new Error(`Koios ${endpoint}: ${resp.status}`);
  return resp.json();
}

function mapUtxo(r: any): UTxO {
  return {
    input: { txHash: r.tx_hash, outputIndex: r.tx_index },
    output: {
      address: r.address,
      amount: [
        { unit: "lovelace", quantity: r.value },
        ...(r.asset_list ?? []).map((a: any) => ({
          unit: a.policy_id + a.asset_name,
          quantity: String(a.quantity),
        })),
      ],
      dataHash: r.datum_hash ?? undefined,
      plutusData: r.inline_datum?.bytes ??
        (r.inline_datum?.value
          ? JSON.stringify(r.inline_datum.value)
          : undefined),
    },
  };
}

export async function fetchAddressUtxos(
  address: string,
  asset?: string,
): Promise<UTxO[]> {
  const body: Record<string, unknown> = { _addresses: [address] };
  if (asset) body._asset = asset;
  const rows = await post("/address_utxos", body);
  return (rows as any[]).map(mapUtxo);
}

export async function chainTime(): Promise<number> {
  const [tip] = await get("/tip");
  return Number(tip.block_time) * 1000;
}

export async function submitTx(cbor: string): Promise<string> {
  const bytes = Uint8Array.from(
    cbor.match(/.{2}/g)!.map((h) => parseInt(h, 16)),
  );
  const resp = await fetch(`${BASE}/submittx`, {
    method: "POST",
    headers: { "Content-Type": "application/cbor" },
    body: bytes,
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Submit failed (${resp.status}): ${text}`);
  }
  const hash = await resp.text();
  return hash.replace(/^"|"$/g, "");
}

export async function fetchSettingsDatum(
  settingsAddress: string,
  settingsUnit: string,
): Promise<{ feeBps: number; feeAddress: string; paused: boolean } | null> {
  try {
    const utxos = await fetchAddressUtxos(settingsAddress, settingsUnit);
    const u = utxos.find(
      (x) =>
        x.output.plutusData &&
        x.output.amount.some(
          (a) => a.unit === settingsUnit && BigInt(a.quantity) > 0n,
        ),
    );
    if (!u?.output.plutusData) return null;
    const raw = u.output.plutusData;
    const json =
      typeof raw === "string" && raw.startsWith("{")
        ? JSON.parse(raw)
        : raw;
    const current = json?.fields?.[0];
    const params = current?.fields?.[0];
    if (!params?.fields) return null;
    const paused = params.fields[0]?.constructor === 1;
    const feeBps = Number(params.fields[1]?.int ?? 100);
    const feeAddrField = params.fields[2];
    const paymentHash = feeAddrField?.fields?.[0]?.fields?.[0]?.bytes ?? "";
    return { feeBps, feeAddress: paymentHash, paused };
  } catch {
    return null;
  }
}

export const koiosFetcher = {
  fetchAddressUTxOs: fetchAddressUtxos,
  fetchUTxOs: async (hash: string) => {
    const rows = await post("/tx_utxos", { _tx_hashes: [hash] });
    if (!rows.length) return [];
    const tx = rows[0];
    return (tx.outputs ?? []).map((o: any) => ({
      input: { txHash: tx.tx_hash, outputIndex: o.tx_index },
      output: {
        address: o.payment_addr?.bech32 ?? "",
        amount: [
          { unit: "lovelace", quantity: o.value },
          ...(o.asset_list ?? []).map((a: any) => ({
            unit: a.policy_id + a.asset_name,
            quantity: String(a.quantity),
          })),
        ],
        plutusData: o.inline_datum?.bytes ?? undefined,
      },
    }));
  },
  get: async (endpoint: string) => {
    if (endpoint === "blocks/latest") {
      const [tip] = await get("/tip");
      return { time: tip.block_time, height: tip.block_height, slot: tip.abs_slot };
    }
    throw new Error(`Unsupported: ${endpoint}`);
  },
  submitTx,
};
