// Endereço para onde o Mercado Pago devolve o comprador depois do pagamento.
// O MP recusa hosts que não sejam https públicos e qualquer host contendo "--"
// (pré-visualizações), então só aceitamos os endereços oficiais do site.
export const DEFAULT_RETURN_ORIGIN = "https://www.metodochoa.com.br";

const ALLOWED_RETURN_HOSTS = new Set([
  "www.metodochoa.com.br",
  "metodochoa.com.br",
  "exam-roadmap-buddy.lovable.app",
]);

export function resolveReturnOrigin(requestOrigin: string | null | undefined): string {
  if (!requestOrigin) return DEFAULT_RETURN_ORIGIN;
  try {
    const url = new URL(requestOrigin);
    if (url.protocol === "https:" && ALLOWED_RETURN_HOSTS.has(url.hostname.toLowerCase())) {
      return `https://${url.hostname.toLowerCase()}`;
    }
  } catch {
    // origem malformada: usa o endereço oficial
  }
  return DEFAULT_RETURN_ORIGIN;
}
