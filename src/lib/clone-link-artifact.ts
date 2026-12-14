import { unzipSync } from "fflate";
import { CLONE_DISCOVERY_LIMIT, CLONE_FINDINGS_NAME } from "./bot/clone-link.ts";

const REPO_API = "https://api.github.com/repos/fashfdhgacd/koleksi_dr_pinguinn";
const REPO_ID = 1370567285;
const WORKFLOW = ".github/workflows/clone-link-collector.yml";
const MAX_ARCHIVE_BYTES = 2_000_000;
const FILE = `${CLONE_FINDINGS_NAME}.json`;

export type CloneArtifact = { id: number; runId: number };
export class CloneArtifactError extends Error {}

function githubRequest(path: string, token: string, fetchImpl: typeof fetch) {
  return fetchImpl(REPO_API + path, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "user-agent": "koleksidrpinguin-clone-link",
    },
    redirect: "manual",
    signal: AbortSignal.timeout(8_000),
  });
}

export async function recentCloneArtifacts(token: string, fetchImpl = fetch): Promise<CloneArtifact[]> {
  const response = await githubRequest(`/actions/artifacts?name=${CLONE_FINDINGS_NAME}&per_page=6`, token, fetchImpl);
  if (!response.ok) throw new CloneArtifactError(`Daftar hasil GitHub gagal dibaca (HTTP ${response.status}).`);
  const { artifacts } = await response.json();
  if (!Array.isArray(artifacts)) throw new CloneArtifactError("Daftar hasil GitHub tidak valid.");
  return artifacts.flatMap((item) => {
    const run = item?.workflow_run;
    if (
      item?.name !== CLONE_FINDINGS_NAME ||
      item.expired ||
      !Number.isSafeInteger(item.id) ||
      !Number.isSafeInteger(run?.id) ||
      item.size_in_bytes > MAX_ARCHIVE_BYTES ||
      run.repository_id !== REPO_ID ||
      run.head_repository_id !== REPO_ID ||
      run.head_branch !== "main"
    ) return [];
    return [{ id: item.id, runId: run.id }];
  }).slice(0, 3).reverse();
}

export async function readCloneArtifact(artifact: CloneArtifact, token: string, fetchImpl = fetch): Promise<unknown[] | null> {
  const runResponse = await githubRequest(`/actions/runs/${artifact.runId}`, token, fetchImpl);
  if (!runResponse.ok) throw new CloneArtifactError(`Run GitHub gagal dibaca (HTTP ${runResponse.status}).`);
  const run = await runResponse.json();
  if (
    typeof run?.path !== "string" ||
    run.path.split("@")[0] !== WORKFLOW ||
    run.head_branch !== "main" ||
    run.conclusion !== "success" ||
    (run.event !== "schedule" && run.event !== "workflow_dispatch")
  ) return null;

  const archive = await githubRequest(`/actions/artifacts/${artifact.id}/zip`, token, fetchImpl);
  if (archive.status === 410) return null;
  const location = archive.headers.get("location");
  if (archive.status !== 302 || !location) {
    throw new CloneArtifactError(`Unduhan hasil GitHub gagal (HTTP ${archive.status}).`);
  }
  const url = new URL(location);
  if (url.protocol !== "https:" || url.username || url.password || url.port) {
    throw new CloneArtifactError("Alamat unduhan hasil GitHub tidak valid.");
  }
  // The signed download URL works without forwarding the repository token.
  // Workers support manual redirects here. Treat any further redirect as a failed download.
  const data = await fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(8_000) });
  if (!data.ok) throw new CloneArtifactError(`Unduhan hasil GitHub gagal (HTTP ${data.status}).`);
  const bytes = await data.arrayBuffer();
  if (bytes.byteLength > MAX_ARCHIVE_BYTES) throw new CloneArtifactError("Ukuran hasil GitHub melebihi batas.");
  try {
    const files = unzipSync(new Uint8Array(bytes), {
      filter: (entry) => entry.name === FILE && entry.originalSize <= MAX_ARCHIVE_BYTES,
    });
    if (!files[FILE]) throw new Error("missing file");
    const items = JSON.parse(new TextDecoder().decode(files[FILE]));
    if (!Array.isArray(items) || items.length > CLONE_DISCOVERY_LIMIT) throw new Error("invalid batch");
    return items;
  } catch {
    throw new CloneArtifactError("File temuan GitHub tidak valid.");
  }
}
