// Escolhe o que abrir pelo endereço: /kaltinho é só o chat, em janela própria (Kaltinho do computador);
// qualquer outro endereço é o app.
import { Suspense, lazy } from "react";
import App from "./App";
import { JANELA_KALTINHO } from "./rotaKaltinho";

const JanelaKaltinho = lazy(() => import("./JanelaKaltinho"));

export default function Raiz() {
  if (!JANELA_KALTINHO) return <App />;
  return (
    <Suspense fallback={null}>
      <JanelaKaltinho />
    </Suspense>
  );
}
