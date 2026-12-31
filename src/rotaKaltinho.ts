// true quando o endereço é /kaltinho: só o chat, em janela própria (Kaltinho do computador).
export const JANELA_KALTINHO = window.location.pathname.replace(/\/+$/, "") === "/kaltinho";
