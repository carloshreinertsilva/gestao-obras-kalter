import { useRef, type InputHTMLAttributes } from "react";
import { formatarNumero, lerNumero, mascaraMoeda } from "./numero";

// Campo de dinheiro digitado como na maquininha de cartao (pedido do Carlos, 03/12/2026): os numeros entram da direita
// para a esquerda e a virgula se posiciona sozinha ("36300000" -> "363.000,00"). Colar um valor pronto ("850", "1.234,56",
// "R$ 15.000") usa a leitura unica do app (lerNumero). Peso, quantidade, km e % seguem no CampoNumero.
type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type" | "inputMode"> & {
  /** texto brasileiro ("1.234,56") ou numero */
  valor: string | number | null | undefined;
  /** texto formatado ("" = vazio) e o numero lido (NaN = vazio) */
  onChange: (texto: string, n: number) => void;
  /** aceita valor negativo (tecla "-") */
  negativo?: boolean;
  /** chamado ao sair do campo com o numero que aparece (NaN se vazio) */
  onConfirmar?: (n: number) => void;
};

export function CampoMoeda({ valor, onChange, negativo = false, onConfirmar, onFocus, onBlur, onPaste, onMouseUp, autoComplete = "off", ...resto }: Props) {
  const colado = useRef<string | null>(null);
  const acabouDeEntrar = useRef(false);
  const n = typeof valor === "number" ? valor : lerNumero(valor);
  const exibido = Number.isNaN(n) ? String(valor ?? "").trim() && typeof valor === "string" ? valor : "" : formatarNumero(n, 2);
  return (
    <input
      {...resto}
      type="text"
      inputMode={negativo ? "text" : "numeric"}
      autoComplete={autoComplete}
      value={exibido}
      onPaste={(e) => {
        colado.current = e.clipboardData.getData("text");
        onPaste?.(e);
      }}
      onChange={(e) => {
        const textoColado = colado.current;
        colado.current = null;
        let texto: string;
        if (textoColado !== null) {
          const lido = lerNumero(textoColado);
          if (Number.isNaN(lido)) return; // texto que nao e valor: fica como estava
          texto = formatarNumero(negativo ? lido : Math.abs(lido), 2);
        } else {
          const apagando = String((e.nativeEvent as InputEvent).inputType || "").startsWith("delete");
          texto = mascaraMoeda(e.target.value, { apagando, negativo });
        }
        onChange(texto, lerNumero(texto));
      }}
      // entrar no campo seleciona tudo: o primeiro numero digitado substitui o valor antigo
      onFocus={(e) => {
        acabouDeEntrar.current = true;
        e.currentTarget.select();
        onFocus?.(e);
      }}
      onMouseUp={(e) => {
        if (acabouDeEntrar.current) e.currentTarget.select();
        acabouDeEntrar.current = false;
        onMouseUp?.(e);
      }}
      onBlur={(e) => {
        acabouDeEntrar.current = false;
        if (exibido === "-") onChange("", NaN);
        onConfirmar?.(lerNumero(exibido));
        onBlur?.(e);
      }}
    />
  );
}
