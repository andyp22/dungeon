/**
 * The parts of Foundry's client API this module uses, written by hand from Foundry 13.351. Add to
 * it only what is used, after checking the installed version.
 */
declare const Hooks: {
  once(name: 'init' | 'ready', run: () => void): number;
};
