import { Router, type Request, type Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { registrarToolsNoto, type ContextoMedicoMcp, type DepsToolsMcp } from './tools.js';

export interface DepsRouterMcp extends DepsToolsMcp {
  autenticar: (token: string) => Promise<string | null>;
  harnessMcpToken?: string;
}

function tokenIgual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

async function resolverContextoMedico(
  deps: DepsRouterMcp,
  req: Request
): Promise<ContextoMedicoMcp | { status: number; detalhe: string }> {
  const header = req.header('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return { status: 401, detalhe: 'Autenticação necessária (Bearer token).' };

  // Autenticação serviço-a-serviço do harness (token interno + X-Noto-Medico-Id)
  if (deps.harnessMcpToken && tokenIgual(token, deps.harnessMcpToken)) {
    const medicoIdHeader = (req.header('x-noto-medico-id') || '').trim();
    if (!z.string().uuid().safeParse(medicoIdHeader).success) {
      return { status: 400, detalhe: 'Cabeçalho X-Noto-Medico-Id inválido ou ausente.' };
    }
    const conta = (await deps.pool.query(
      `select m.id as medico_id, u.id as usuario_id
       from medicos m
       join usuarios u on u.id = m.usuario_id
       where m.id = $1 and u.ativo = true
       limit 1`,
      [medicoIdHeader]
    )).rows[0];
    if (!conta) return { status: 403, detalhe: 'Conta médica não encontrada ou inativa.' };
    return { medicoId: conta.medico_id, usuarioId: conta.usuario_id };
  }

  const authUserId = await deps.autenticar(token);
  if (!authUserId) return { status: 401, detalhe: 'Sessão inválida ou expirada.' };

  const conta = (await deps.pool.query(
    `select m.id as medico_id, u.id as usuario_id
     from medicos m
     join usuarios u on u.id = m.usuario_id
     where u.auth_user_id = $1 and u.ativo = true
     limit 1`,
    [authUserId]
  )).rows[0];

  if (!conta) return { status: 403, detalhe: 'Conta médica não encontrada ou inativa.' };
  return { medicoId: conta.medico_id, usuarioId: conta.usuario_id };
}

export function criarRouterMcp(deps: DepsRouterMcp): Router {
  const router = Router();

  router.post('/', async (req: Request, res: Response) => {
    try {
      const contexto = await resolverContextoMedico(deps, req);
      if ('status' in contexto) {
        res.status(contexto.status).json({ ok: false, detalhe: contexto.detalhe });
        return;
      }

      const server = new McpServer({ name: 'noto-mcp', version: '0.1.0' });
      registrarToolsNoto(server, deps, contexto);

      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });

      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err: any) {
      console.error('[MCP] Erro ao processar requisição:', err?.message || err);
      if (!res.headersSent) {
        res.status(500).json({ ok: false, detalhe: 'Erro interno ao processar requisição MCP.' });
      }
    }
  });

  router.all('/', (_req: Request, res: Response) => {
    res.status(405).json({ ok: false, detalhe: 'Método não permitido. Use POST /mcp.' });
  });

  return router;
}
