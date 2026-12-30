// A scan reads 1 as l or I, and 0 as O. This is put right only where a number or a die must stand,
// so that words are left as they are.

const DICE = new Set(['2', '3', '4', '6', '8', '10', '12', '20', '100']);
const digits = (text: string) => text.replace(/[lI]/g, '1').replace(/O/g, '0');

export function repairNumbers(text: string): string {
  return (
    text
      // Dice: "ld8", "l d3".
      .replace(/(?<![A-Za-z0-9])([0-9lIO]{1,3}) ?d([0-9lIO]{1,3})(?![A-Za-z0-9])/g, (all, count: string, die: string) =>
        /^[1-9]\d*$/.test(digits(count)) && DICE.has(digits(die)) ? `${digits(count)}d${digits(die)}` : all,
      )
      // A die on its own: "dlOO".
      .replace(/(?<![A-Za-z0-9])d([0-9lIO]{1,3})(?![A-Za-z0-9])/g, (all, die: string) => (/[\dO]/.test(die) && DICE.has(digits(die)) ? `d${digits(die)}` : all))
      // Modifiers: "+O". Not "I", which starts words and marks places.
      .replace(/(?<![A-Za-z])([+-])([0-9lO]{1,2})(?![A-Za-z0-9])/g, (_, sign: string, value: string) => sign + digits(value))
      // After the words of a statistics block: "DC lO", and "Armor Class l 5" where the scan parted a leading 1 from its number.
      // Other numbers that stand apart are left apart.
      .replace(/\b(Armor Class|Hit Points|DC) (l [\dlO]{1,2}(?![A-Za-z0-9-])|[\dlO]+(?![A-Za-z0-9]))/g, (_, label: string, value: string) => `${label} ${digits(value.replace(' ', ''))}`)
      // Before a unit: "lO feet".
      .replace(/\b[lO0-9]{2,}(?= (?:feet|foot|ft\.|miles|pounds|gp|sp|cp|XP)\b)/g, digits)
      // Mixed with digits: "1O", "l5". Not "I", which marks places on maps, nor "O2": no number starts with 0.
      .replace(/\b(?=[lO]*\d)[\dl][\dlO]+\b/g, digits)
  );
}
