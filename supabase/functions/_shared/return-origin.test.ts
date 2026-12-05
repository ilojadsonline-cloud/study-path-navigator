import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { DEFAULT_RETURN_ORIGIN, resolveReturnOrigin } from "./return-origin.ts";

Deno.test("endereços oficiais do site são mantidos no retorno do pagamento", () => {
  assertEquals(resolveReturnOrigin("https://www.metodochoa.com.br"), "https://www.metodochoa.com.br");
  assertEquals(resolveReturnOrigin("https://exam-roadmap-buddy.lovable.app"), "https://exam-roadmap-buddy.lovable.app");
});

Deno.test("pré-visualização, localhost e origens desconhecidas voltam para o site oficial", () => {
  for (const origin of [
    "https://id-preview--4f132ac6-cf8e-4e9c-8f02-184866372d16.lovable.app",
    "http://localhost:8080",
    "http://www.metodochoa.com.br",
    "https://www.metodochoa.com.br.evil.com",
    "https://outro.lovable.app",
    "nao-e-url",
    "",
    null,
  ]) {
    assertEquals(resolveReturnOrigin(origin), DEFAULT_RETURN_ORIGIN);
  }
});
