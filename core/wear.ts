// What a built-in figure can wear, and what its parts are called when they get a colour.

/** Any of these makes a fine figure: one body that bends, a sculpted face, hands that close around things, clothes with folds. It takes a moment longer to build. */
export const FINE: Record<string, string> = {
  fine: 'a sculpted body and face', crowd: 'the same with little detail, for the many in the back',
  woman: 'a woman\'s build', old: 'lines in the face', waves: 'long wavy hair', curls: 'short curly hair', cropped: 'hair cut close to the head', 'short-beard': 'a short beard', goatee: 'a beard around the mouth',
  robe: 'a full dress to the floor', tunic: 'a loose shirt over the hips', open: 'the jacket or coat stands open', loose: 'wide sleeves', silk: 'the cloth shines', sleeveless: 'bare arms', 'short-sleeves': 'sleeves to the middle of the upper arm', 'rolled-sleeves': 'sleeves rolled up to the elbow', 'hanging-sleeves': 'panels that hang from the arms to the ground', 'low-neck': 'a low neckline', panel: 'a long panel down the front of a dress', torn: 'a dress torn off at the knee', 'short-trousers': 'trousers to the calf',
  buttons: 'two rows of buttons', 'wide-belt': 'makes the belt wide', jewels: 'stones and a border on chest and belt', sash: 'a band across the chest', shawl: 'a cloth over one shoulder and around the hips', cape: 'a cape over one shoulder', mantle: 'a wide stiff collar over the shoulders', veil: 'a veil from the head to the ground',
  epaulettes: 'shoulder boards with a fringe', breastplate: 'a plate on chest and back', bracers: 'plates on the forearms', armor: 'plates from neck to foot', visor: 'a closed helmet with a dark face', gloves: 'gloves', barefoot: 'bare feet', sandals: 'sandals',
  headband: 'a band around the head', headscarf: 'a cloth around head and neck', circlet: 'a thin crown of leaves', crown: 'a broad crown', goggles: 'goggles pushed up on the forehead',
};
/** What only the simple figure can wear. */
export const SIMPLE_ONLY = ['tie', 'scarf', 'puffer', 'bag', 'backpack', 'tail'];
/** A plain stand-in instead of a person. A video model copies limbs, clothes and gestures it sees, so for clips this is what to use. */
export const PILLAR = 'pillar';
export const WEAR: Record<string, string> = {
  [PILLAR]: 'a stand-in: one pillar and a head with a bump where the face is, in one colour, without arms, legs or clothes',
  face: 'eyes, brows and a mouth',
  hair: 'short hair', 'long-hair': 'hair over the shoulders', bob: 'hair to the chin', bun: 'hair in a bun', ponytail: 'a low ponytail', braid: 'one braid down the back',
  beard: 'a full beard', moustache: 'a moustache', glasses: 'glasses', sunglasses: 'dark glasses', eyes: 'glowing eyes',
  cap: 'a cap with a peak', 'peaked-cap': 'an officer\'s cap', fedora: 'a hat with a brim', beanie: 'a knitted cap', 'chef-hat': 'a tall white hat', helmet: 'a helmet', hood: 'a hood',
  jacket: 'an open jacket with lapels', coat: 'a coat to the knees', puffer: 'a quilted jacket', cloak: 'a cloak', collar: 'a high closed collar', tie: 'a shirt front and a tie', apron: 'an apron', scarf: 'a scarf', belt: 'a belt',
  gown: 'a dress to the shins', skirt: 'a skirt to the knees', 'long-skirt': 'a skirt to the ankles', boots: 'high boots',
  bag: 'a bag across the body', backpack: 'a backpack', tail: 'a furry tail that moves', slim: 'a slim build', heavy: 'a heavy build',
  'no-hand-r': 'leaves out the `r` hand, so that a thing held there can be a hand of your own', 'no-hand-l': 'the same for the `l` hand',
  ...FINE,
};
export const COLORS: Record<string, string> = {
  body: 'clothes, unless something below says otherwise', torso: 'chest', arm: 'sleeves', legs: 'trousers', shoes: 'shoes', head: 'skin of head and hands; with `face` it is the hair instead when the two differ', face: 'skin',
  hair: 'hair, brows and beard', shirt: 'what shows under a jacket', tie: 'tie', hat: 'anything on the head', band: 'the band of a hat, straps', eyes: 'glowing eyes', tail: 'tail', apron: 'apron', scarf: 'scarf', bag: 'bag',
  trim: 'borders, buttons, buckles, crowns', cape: 'cape and cloak', sash: 'sash', shawl: 'shawl', armor: 'plates', jewel: 'stones', iris: 'the colour of the eyes', gloves: 'gloves', panel: 'the panel of a dress', sleeves: 'hanging sleeves', skirt: 'the skirt, when it differs from the top', veil: 'veil',
};
/** What is wrong with these clothes together, if anything. */
export function clash(attach: string[]): string | null {
  const more = attach.filter(a => a !== PILLAR);
  if (attach.includes(PILLAR) && more.length) return `a "${PILLAR}" is a plain stand-in and wears nothing else. Leave out ${more.map(a => `"${a}"`).join(', ')}, or leave out "${PILLAR}"`;
  const fine = attach.find(a => Object.hasOwn(FINE, a)), only = attach.filter(a => SIMPLE_ONLY.includes(a));
  return fine && only.length ? `"${fine}" makes it a fine figure, which cannot wear ${only.map(a => `"${a}"`).join(', ')}. Leave that out, or use only names of the simple figure` : null;
}
