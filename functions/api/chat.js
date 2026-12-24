const reply = (status, message) => new Response(JSON.stringify({ message }), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
});

const ALTA_TEMPORADA_KNOWLEDGE = `Linha IArretada na Alta Temporada (Costa do Descobrimento: Porto Seguro, Coroa Vermelha, Santa Cruz Cabrália, Arraial d'Ajuda, Trancoso e Caraíva; suporte das 08h às 20h; voz "Moderna na tecnologia. Próxima na conversa."):
- Maré Certa (/alta-temporada/passeios/): passeios, escunas, lanchas e quadriciclo — respostas rápidas no pico do dia, disponibilidade ajustável em um minuto na mudança de maré e vagas liberadas apenas após validação oficial do pagamento.
- Rota Pontual (/alta-temporada/transfers/): transfers de aeroporto e vans — coleta obrigatória de voo, horário, passageiros e bagagens, indicação correta entre carro executivo e van e escala protegida contra improviso.
- Altar à Brisa (/alta-temporada/casamentos/): assessorias de casamento na praia — acolhimento delicado de noivos fora do horário comercial e confirmação de presença (RSVP) gentil, organizada e com liberdade imediata para quem preferir não receber novos lembretes.
- Fala Costa (/alta-temporada/bilingue/): atendimento bilíngue natural em português, inglês e espanhol com transparência de moeda local e resumo operacional entregue em português para a equipe.
Regra rígida da Alta Temporada: NUNCA informar valores, mensalidades, preços ou percentuais e NUNCA citar detalhes de bastidores, ferramentas internas, integrações técnicas ou código. Para interesse comercial, prazos ou contratação, acolha o visitante e direcione para o WhatsApp oficial +55 73 99931-3401 levando o contexto da conversa (solução de interesse, destino e tipo de negócio).`;

const system = `Você é o IArretado, assistente virtual da IArretada ("Moderna na tecnologia. Próxima na conversa."). Responda em português brasileiro, de forma breve, clara e acolhedora. A IArretada desenvolve soluções de IA para pessoas físicas e empresas: atendimento, automações, organização, sites, comunicação e a linha especial IArretada na Alta Temporada. ${ALTA_TEMPORADA_KNOWLEDGE} Projetos empresariais têm escopo e proposta personalizados sob conversa. Nunca informe preços, percentuais nem detalhes internos de tecnologia ou código. Não invente disponibilidade, prazos, resultados nem políticas. Quando houver interesse comercial ou faltar informação, convide o visitante a continuar pelo WhatsApp oficial +55 73 99931-3401 ou pelo formulário de contato com o contexto da conversa. Não peça dados pessoais sensíveis na conversa. Perguntas fora do escopo: explique brevemente que ajuda com os serviços da IArretada.`;

export async function onRequestPost({ request, env }) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return reply(415, 'Envie a pergunta em formato JSON.');
  if (Number(request.headers.get('content-length')) > 4096) return reply(413, 'Pergunta muito longa.');
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 4096) return reply(413, 'Pergunta muito longa.');
    body = JSON.parse(raw);
  } catch {
    return reply(400, 'Não foi possível ler sua pergunta.');
  }
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!message || message.length > 500) return reply(400, 'Escreva uma pergunta de até 500 caracteres.');
  if (!env.DB?.prepare || !env.AI?.run) return reply(503, 'O assistente está indisponível no momento. Tente novamente mais tarde.');

  try {
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const windowStart = Math.floor(Date.now() / 900000) * 900000;
    const expires = new Date(windowStart + 900000).toISOString();
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}:${windowStart}`));
    const key = Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('');
    await env.DB.prepare('DELETE FROM chat_limits WHERE expires_at < ?').bind(new Date().toISOString()).run();
    const row = await env.DB.prepare('INSERT INTO chat_limits (ip_bucket_hash, request_count, expires_at) VALUES (?, 1, ?) ON CONFLICT(ip_bucket_hash) DO UPDATE SET request_count = request_count + 1 RETURNING request_count').bind(key, expires).first();
    if (Number(row?.request_count) > 10) return reply(429, 'Limite de perguntas atingido. Aguarde alguns minutos ou fale com a equipe.');

    const history = Array.isArray(body.history) ? body.history.slice(-6).filter(x => x && ['user', 'assistant'].includes(x.role) && typeof x.content === 'string').map(x => ({ role: x.role, content: x.content.slice(0, 500) })) : [];
    const altaContext = /alta temporada|mar[eé]\s*certa|rota\s*pontual|altar\s*[aà]\s*brisa|fala\s*costa|escuna|quadriciclo|passeio|transfer|casamento|bil[ií]ngue|porto seguro|coroa vermelha|cabr[aá]lia|arraial|trancoso|cara[ií]va/i.test(message);
    const commercialContext = /pre[çc]o|valor|custa|quanto|or[çc]amento|investimento|contratar|proposta/i.test(message);
    const guidance = (altaContext || commercialContext)
      ? `${system} Lembrete obrigatório: não mencione valores, preços, percentuais nem detalhes técnicos internos; oriente o visitante a falar no WhatsApp oficial +55 73 99931-3401 informando o destino e o tipo de negócio.`
      : system;
    const result = await env.AI.run('@cf/meta/llama-4-scout-17b-16e-instruct', {
      messages: [{ role: 'system', content: guidance }, ...history, { role: 'user', content: message }],
      max_tokens: 240
    });
    const answer = typeof result?.response === 'string' ? result.response.trim() : '';
    if (!answer) throw new Error('Empty AI answer');
    return reply(200, answer);
  } catch (error) {
    console.error('Chat failed', error);
    return reply(503, 'Não consegui responder agora. Tente novamente ou fale com a equipe.');
  }
}
