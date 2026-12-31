// Decide quando um prato na balança vira comanda. Um prato gera uma comanda só: depois de lançar,
// é preciso esvaziar a balança. Ao abrir a tela também, para um prato já lançado não sair duas vezes.
export const HOLD_MS = 1000;
const TOLERANCE = 5;
export function createWeigher({ min = 50, hold = HOLD_MS } = {}) {
  let armed = false,
    launched = false,
    anchor = null,
    since = 0;
  const reset = () => {
    anchor = null;
  };
  return {
    push(sample, now) {
      const { status, grams = 0 } = sample || {};
      if (status === 'empty' || status === 'negative' || (status === 'ok' && grams < min)) {
        armed = true;
        launched = false;
        reset();
        return { state: 'vazia', grams: 0 };
      }
      if (status !== 'ok') {
        reset();
        if (status === 'unstable') return { state: armed ? 'pesando' : 'retire', grams: 0 };
        if (status === 'silent' && launched) return { state: 'retire', grams: 0, silent: true };
        return { state: status === 'overload' ? 'excesso' : 'sem-sinal', grams: 0 };
      }
      if (!armed) return { state: 'retire', grams };
      if (anchor === null || Math.abs(grams - anchor) > TOLERANCE) {
        anchor = grams;
        since = now;
      }
      if (now - since < hold) return { state: 'pesando', grams };
      armed = false;
      launched = true;
      reset();
      return { state: 'pronto', grams };
    },
    // Para balança que não informa o zero: quem atende confirma que o prato saiu.
    release() {
      armed = true;
      launched = false;
      reset();
    },
  };
}
