import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { CLONE_COLLECTOR_AUDIENCE } from "./bot/clone-link.ts";

const ISSUER = "https://token.actions.githubusercontent.com";
const REPOSITORY_ID = "1370567285";
const MAIN_REF = "refs/heads/main";
const WORKFLOW_REF = `fashfdhgacd/koleksi_dr_pinguinn/.github/workflows/clone-link-collector.yml@${MAIN_REF}`;
const keys = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`), { timeoutDuration: 5_000 });

export async function isCloneCollectorRequest(request: Request, getKey: JWTVerifyGetKey = keys): Promise<boolean> {
  const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(
    request.headers.get("authorization") || "",
  )?.[1];
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, getKey, {
      algorithms: ["RS256"],
      issuer: ISSUER,
      audience: CLONE_COLLECTOR_AUDIENCE,
      requiredClaims: ["iat", "exp"],
      maxTokenAge: "10 minutes",
    });
    return (
      payload.repository_id === REPOSITORY_ID &&
      payload.workflow_ref === WORKFLOW_REF &&
      payload.ref === MAIN_REF &&
      (payload.event_name === "schedule" || payload.event_name === "workflow_dispatch")
    );
  } catch {
    return false;
  }
}
