// Decide quando um prato na balança vira comanda. Um prato gera uma comanda só: depois de lançar,
// é preciso esvaziar a balança. Ao abrir a tela também, para um prato já lançado não sair duas vezes.
export const HOLD_MS = 1000;
const TOLERANCE = 5;
// Balança em movimento por um instante é normal; por mais que isto, ela não está informando o zero.
const RESTLESS_MS = 3000;
export function createWeigher({ min = 50, hold = HOLD_MS } = {}) {
  let armed = false,
    launched = false,
    anchor = null,
    since = 0,
    restless = null;
  const arm = () => {
    armed = true;
    launched = false;
    anchor = null;
    restless = null;
  };
  return {
    push(sample, now) {
      const { status, grams = 0 } = sample || {};
      if (status === 'empty' || status === 'negative' || (status === 'ok' && grams < min)) {
        arm();
        return { state: 'vazia', grams: 0 };
      }
      if (status !== 'ok') {
        anchor = null;
        if (status === 'overload') return { state: 'excesso', grams: 0 };
        restless ??= now;
        const moving = status === 'unstable';
        // Sem peso na leitura e sem aviso de vazia: quem atende pode liberar o próximo prato à mão.
        const manual = !armed && (!moving || now - restless >= RESTLESS_MS);
        if (armed) return { state: moving ? 'pesando' : 'sem-sinal', grams: 0, manual };
        return { state: moving || launched ? 'retire' : 'sem-sinal', grams: 0, manual };
      }
      restless = null;
      if (!armed) return { state: 'retire', grams, manual: false };
      if (anchor === null || Math.abs(grams - anchor) > TOLERANCE) {
        anchor = grams;
        since = now;
      }
      if (now - since < hold) return { state: 'pesando', grams };
      armed = false;
      launched = true;
      anchor = null;
      return { state: 'pronto', grams };
    },
    release: arm,
  };
}
