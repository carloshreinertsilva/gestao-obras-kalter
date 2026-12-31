// Planilhas geradas pelo Kaltinho (p57): o arquivo fica na tabela assistente_arquivos e a resposta traz em `anexos`
// o nome e o arquivo_id. O banco devolve o conteúdo (bytea) como texto "\x" + hexadecimal.
import { supabase } from "./supabase";

export function bytesDoHex(hex: string): Uint8Array {
  const limpo = hex.startsWith("\\x") ? hex.slice(2) : hex;
  if (limpo.length % 2 !== 0 || /[^0-9a-fA-F]/.test(limpo)) throw new Error("Arquivo em formato inesperado.");
  const bytes = new Uint8Array(limpo.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(limpo.substr(i * 2, 2), 16);
  return bytes;
}

/** Busca o arquivo (a RLS só entrega os do próprio usuário) e dispara o download no navegador. */
export async function baixarArquivoKaltinho(arquivoId: string): Promise<void> {
  const { data, error } = await supabase
    .from("assistente_arquivos")
    .select("nome, tipo, dados")
    .eq("id", arquivoId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Arquivo não encontrado. Peça a planilha de novo.");
  const bytes = bytesDoHex(String(data.dados));
  const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: String(data.tipo) }));
  const link = document.createElement("a");
  link.href = url;
  link.download = String(data.nome);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
