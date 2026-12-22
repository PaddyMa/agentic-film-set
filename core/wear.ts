// What a built-in figure can wear, and what its parts are called when they get a colour.

export const WEAR: Record<string, string> = {
  face: 'eyes, brows and a mouth. Use it whenever a face matters',
  hair: 'short hair', 'long-hair': 'hair over the shoulders', bob: 'hair to the chin', bun: 'hair in a bun', ponytail: 'a low ponytail', braid: 'one braid down the back',
  beard: 'a full beard', moustache: 'a moustache', glasses: 'glasses', sunglasses: 'dark glasses', eyes: 'glowing eyes',
  cap: 'a cap with a peak', 'peaked-cap': 'an officer\'s cap', fedora: 'a hat with a brim', beanie: 'a knitted cap', 'chef-hat': 'a tall white hat', helmet: 'a helmet', hood: 'a hood',
  jacket: 'an open jacket with lapels', coat: 'a coat to the knees', puffer: 'a quilted jacket', cloak: 'a cloak', collar: 'a high closed collar', tie: 'a shirt front and a tie', apron: 'an apron', scarf: 'a scarf', belt: 'a belt',
  gown: 'a dress to the shins', skirt: 'a skirt to the knees', 'long-skirt': 'a skirt to the ankles', boots: 'high boots',
  bag: 'a bag across the body', backpack: 'a backpack', tail: 'a furry tail that moves', slim: 'a slim build', heavy: 'a heavy build',
  'no-hand-r': 'leaves out the `r` hand, so that a thing held there can be a hand of your own', 'no-hand-l': 'the same for the `l` hand',
};
export const COLORS: Record<string, string> = {
  body: 'clothes, unless something below says otherwise', torso: 'chest', arm: 'sleeves', legs: 'trousers', shoes: 'shoes', head: 'skin of head and hands; with `face` it is the hair instead when the two differ', face: 'skin',
  hair: 'hair, brows and beard', shirt: 'what shows under a jacket', tie: 'tie', hat: 'anything on the head', band: 'the band of a hat, straps', eyes: 'glowing eyes', tail: 'tail', apron: 'apron', scarf: 'scarf', bag: 'bag',
};
