import { isAgentId } from "@/server/acp/adapters";
import { optionsForAgent, optionsForAgentModel } from "@/server/acp/probe";
import { requireAgentRequestOrigin } from "@/server/acp/validation";
import { InvalidParamsError } from "@/server/weibo/errors";
import { jsonResponse, toErrorResponse } from "@/server/weibo/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    requireAgentRequestOrigin(request);
    const { id } = await context.params;
    if (!isAgentId(id)) {
      throw new InvalidParamsError("A valid Agent identifier is required");
    }
    const searchParams = new URL(request.url).searchParams;
    if (searchParams.has("model")) {
      const model = searchParams.get("model");
      if (!model?.trim() || model.length > 200) {
        throw new InvalidParamsError("A non-empty model parameter is required");
      }
      const configOptions = await optionsForAgentModel(id, model);
      return jsonResponse({ ok: true, configOptions });
    }
    const configOptions = await optionsForAgent(id);
    return jsonResponse({ ok: true, configOptions });
  } catch (error: unknown) {
    return toErrorResponse(error);
  }
}
