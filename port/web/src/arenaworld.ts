// The local arena's 3D world: its models as the game stages them, and the textures they
// draw with. The map builder shows this breakdown so a map can move the arena's props and
// change each asset on its own (editor.ts, editor3d.ts).
//
// Recorded from the running game (the arena after BuildWorld and its own scripts have
// placed the scenery), not read from the member's file, whose own layout puts the city and
// the billboards around the rooftop instead of far below it.

/** A model's local transform (three.js matrix4 elements) and its visibility. */
export interface ArenaModel {
  name: string;
  vis: 'none' | 'front' | 'back' | 'both';
  m: number[];
}

/** One of the arena's textures, and the models that draw with it. */
export interface ArenaTexture {
  name: string;
  /** The image, as the game serves its extracted assets. */
  src: string;
  models: string[];
}

export const ARENA_MODELS: ArenaModel[] = [
  { name: 'laserray', vis: 'both', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -10000, 0, 1] },
  { name: 'gallerplan', vis: 'none', m: [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 3733.87, -178.84, -3725.49, 1] },
  { name: 'stolpe', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -7507.89, -259.54, 1907.58, 1] },
  { name: 'new arena', vis: 'none', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -2.88, 0, 1] },
  { name: 'stolpe.1', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -411.25, 1055.35, -7497.53, 1] },
  { name: 'plane.2', vis: 'both', m: [-1, 0, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -45000, 6000, -9800, 1] },
  { name: 'plane.4', vis: 'both', m: [-1, 0, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -33500, 6000, -9800, 1] },
  { name: 'plane', vis: 'both', m: [0, 0, 1, 0, -1, 0, 0, 0, 0, -1, 0, 0, -24000, 6000, -27000, 1] },
  { name: 'plane.1', vis: 'both', m: [0, 0, 1, 0, -1, 0, 0, 0, 0, -1, 0, 0, -23400, 6000, -16000, 1] },
  { name: 'staden', vis: 'front', m: [0.97, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -72475, 0, 1] },
  { name: 'sarg', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -140182.11, 0, 1] },
  { name: 'plane.3', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 73.27, -70266.38, 0, 1] },
  { name: 'stolpe.4', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2838.21, 33.62, 1796.91, 1] },
  { name: 'glas', vis: 'front', m: [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 2779.8, -227.88, 1901.74, 1] },
  { name: 'fence', vis: 'none', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -72551.13, 0, 1] },
  { name: 'stolpe.13', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3949.88, 72297.02, 7537.66, 1] },
  { name: 'stolpe.12', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -7507.89, 72294.47, 7502.78, 1] },
  { name: 'stolpe.11', vis: 'front', m: [1, 0, 0, 0, 0, 0.98, 0.19, 0, 0, -0.19, 0.98, 0, -7507.89, 72290.58, 5749.92, 1] },
  { name: 'stolpe.10', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -7507.89, 72294.47, -19.77, 1] },
  { name: 'stolpe.9', vis: 'front', m: [1, 0, 0, 0, 0, 0.99, 0.11, 0, 0, -0.11, 0.99, 0, -7507.89, 72290.83, -3850.76, 1] },
  { name: 'stolpe.8', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -7507.89, 72294.47, -7540.43, 1] },
  { name: 'stolpe.7', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -3959.98, 72294.47, 7523.86, 1] },
  { name: 'stolpe.6', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -10.21, 72294.47, 7523.86, 1] },
  { name: 'stolpe.4.1', vis: 'front', m: [1, 0, 0, 0, 0, 0.99, 0.13, 0, 0, -0.13, 0.99, 0, 7533.4, 72286.17, -3904.26, 1] },
  { name: 'stolpe.3', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 7533.4, 72297.02, 3934.59, 1] },
  { name: 'stolpe.2', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 7533.4, 72297.02, 7537.66, 1] },
  { name: 'cube', vis: 'both', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 72334.83, 0, 1] },
  { name: 'stolpe.1.1', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 7533.4, 72294.47, -7540.43, 1] },
  { name: 'stolpe.5', vis: 'front', m: [1, 0, 0, 0, 0, 0.98, 0.18, 0, 0, -0.18, 0.98, 0, 7533.4, 72340.38, 40.84, 1] },
  { name: 'skybox', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -61607.34, 0, 1] },
  { name: 'barrel', vis: 'back', m: [1, 0, -0.09, 0, 0, 1, 0, 0, 0.09, 0, 1, 0, 3509.1, -209.73, -3469.34, 1] },
  { name: 'robotrage', vis: 'none', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -72551.13, 0, 1] },
  { name: 'robotrage.1', vis: 'both', m: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, -441.62, 74536.78, -7284.5, 1] },
  { name: 'fence.1', vis: 'none', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -72551.13, 0, 1] },
  { name: 'stolpe.14', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3730.15, 72434.66, -7544.13, 1] },
  { name: 'stolpe.15', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3730.15, 72434.66, -5456.88, 1] },
  { name: 'stolpe.16', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3730.15, 72434.66, -3734.29, 1] },
  { name: 'stolpe.17', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3730.15, 72434.66, -1943.67, 1] },
  { name: 'stolpe.18', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3730.15, 72434.66, 75.63, 1] },
  { name: 'plane.2.1', vis: 'both', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3727.62, 72716.45, -3699.48, 1] },
  { name: 'plane.1.1', vis: 'both', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 8.97, -545.68, -2.16, 1] },
  { name: 'old stuff', vis: 'none', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
  { name: 'olja', vis: 'none', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -10000, 0, 1] },
  { name: 'oljaa', vis: 'front', m: [3.45, 0, 0, 0, 0, 3.45, 0, 0, 0, 0, 3.45, 0, 1595.59, -321.92, -955.95, 1] },
  { name: 'oljab', vis: 'front', m: [3.45, 0, 0, 0, 0, 3.45, 0, 0, 0, 0, 3.45, 0, 1595.59, -321.92, -955.95, 1] },
  { name: 'oljac', vis: 'front', m: [3.45, 0, 0, 0, 0, 3.45, 0, 0, 0, 0, 3.45, 0, 1595.59, -321.92, -955.95, 1] },
  { name: 'oljad', vis: 'front', m: [3.45, 0, 0, 0, 0, 3.45, 0, 0, 0, 0, 3.45, 0, 1595.59, -321.92, -955.95, 1] },
  { name: 'lim', vis: 'none', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -10000, 0, 1] },
  { name: 'lima', vis: 'front', m: [2.6, 0, 0, 0, 0, 2.6, 0, 0, 0, 0, 2.6, 0, 0, -306.91, -1515.56, 1] },
  { name: 'limb', vis: 'front', m: [2.6, 0, 0, 0, 0, 2.6, 0, 0, 0, 0, 2.6, 0, 0, -306.91, -1515.56, 1] },
  { name: 'limc', vis: 'front', m: [2.6, 0, 0, 0, 0, 2.6, 0, 0, 0, 0, 2.6, 0, 0, -306.91, -1515.56, 1] },
  { name: 'limd', vis: 'front', m: [2.6, 0, 0, 0, 0, 2.6, 0, 0, 0, 0, 2.6, 0, 0, -306.91, -1515.56, 1] },
  { name: 'pang', vis: 'front', m: [4.06, 0, 0, 0, 0, 4.06, 0, 0, 0, 0, 4.06, 0, 0, -10000, 0, 1] },
  { name: 'granat', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1860, -10000, -4357.07, 1] },
  { name: 'mina', vis: 'front', m: [2.11, 0, 0, 0, 0, 2.11, 0, 0, 0, 0, 2.11, 0, 1495.05, -10000, -4485.14, 1] },
  { name: 'spik', vis: 'front', m: [0.16, 0, 0, 0, 0, 0.16, 0, 0, 0, 0, 0.16, 0, 1627.76, -10000, -4527.43, 1] },
  { name: 'pitsmoke', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -4800, -900, 4800, 1] },
  { name: 'pitfire', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -4800, -900, 4800, 1] },
  { name: 'explosion', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -4800, -10000, 4800, 1] },
  { name: 'dummy1', vis: 'none', m: [5.5, 0, 0, 0, 0, 1.8, 0, 0, 0, 0, 6, 0, 0, 60, 0, 1] },
  { name: 'ram liten1', vis: 'front', m: [1.01, 0, 0, 0, 0, 0.76, 0, 0, 0, 0, -0.74, 0, 0, 51.31, 0, 1] },
  { name: 'litethjulhf1', vis: 'front', m: [0.11, 0, 0, 0, 0, 0.56, 0, 0, 0, 0, -0.56, 0, -112.66, 25.04, 64.84, 1] },
  { name: 'navhb.4-copy1', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1666.87, 0, 0, 1] },
  { name: 'litethjulhb1', vis: 'front', m: [0.11, 0, 0, 0, 0, 0.56, 0, 0, 0, 0, -0.56, 0, -112.63, 25.04, -92.13, 1] },
  { name: 'navhb-copy1', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1666.87, 0, 0, 1] },
  { name: 'litethjulvf1', vis: 'front', m: [0.11, 0, 0, 0, 0, 0.56, 0, 0, 0, 0, -0.56, 0, 112.31, 25.04, 64.84, 1] },
  { name: 'navhb.5-copy1', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1666.87, 0, 0, 1] },
  { name: 'litethjulvb1', vis: 'front', m: [0.11, 0, 0, 0, 0, 0.56, 0, 0, 0, 0, -0.56, 0, 112.28, 25.04, -91.63, 1] },
  { name: 'navhb.1-copy1', vis: 'front', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1666.87, 0, 0, 1] },
  { name: 'plog1', vis: 'front', m: [1.24, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 36.51, 107.21, 1] },
];

export const ARENA_TEXTURES: ArenaTexture[] = [
  { name: '#000000', src: '/assets/arena104/w3d/arena/_000000.png', models: ['new arena', 'plane.1.1', 'plane.3', 'sarg', 'skybox', 'staden', 'stolpe.4'] },
  { name: '#000000Raketspel (kopia).png', src: '/assets/arena104/w3d/arena/_000000Raketspel__kopia__png.png', models: ['new arena', 'plane.1', 'plane.2'] },
  { name: '#000000fence.gif', src: '/assets/arena104/w3d/arena/_000000fence_gif.png', models: ['cube', 'fence', 'fence.1', 'new arena', 'plane.2.1'] },
  { name: '#000000miniclipalpha.png', src: '/assets/arena104/w3d/arena/_000000miniclipalpha_png.png', models: ['new arena', 'plane', 'plane.4'] },
  { name: '#FFFFD6', src: '/assets/arena104/w3d/arena/_FFFFD6.png', models: ['glas', 'new arena'] },
  { name: 'MtlPlat.png', src: '/assets/arena104/w3d/arena/MtlPlat_png.png', models: ['new arena', 'plane.1.1'] },
  { name: 'PANG2.gif', src: '/assets/arena104/w3d/arena/PANG2_gif.png', models: ['old stuff', 'pang'] },
  { name: 'PANG2.gifPANG2.gif', src: '/assets/arena104/w3d/arena/PANG2_gifPANG2_gif.png', models: ['old stuff', 'pang'] },
  { name: 'Raketspel.png', src: '/assets/arena104/w3d/arena/Raketspel_png.png', models: ['new arena', 'plane.1', 'plane.2'] },
  { name: 'barrel1.jpg', src: '/assets/arena104/w3d/arena/barrel1_jpg.png', models: ['barrel', 'new arena'] },
  { name: 'barrel2.jpg', src: '/assets/arena104/w3d/arena/barrel2_jpg.png', models: ['barrel', 'fence', 'fence.1', 'new arena', 'stolpe', 'stolpe.1.1', 'stolpe.10', 'stolpe.11', 'stolpe.12', 'stolpe.13', 'stolpe.14', 'stolpe.15', 'stolpe.16', 'stolpe.17', 'stolpe.18', 'stolpe.2', 'stolpe.3', 'stolpe.4', 'stolpe.4.1', 'stolpe.5', 'stolpe.6', 'stolpe.7', 'stolpe.8', 'stolpe.9'] },
  { name: 'fire.png', src: '/assets/arena104/w3d/arena/fire_png.png', models: ['new arena', 'plane.1.1'] },
  { name: 'ground.png', src: '/assets/arena104/w3d/arena/ground_png.png', models: ['new arena', 'plane.1.1'] },
  { name: 'knapp.png', src: '/assets/arena104/w3d/arena/knapp_png.png', models: ['new arena', 'plane.1.1'] },
  { name: 'laseer.png', src: '/assets/arena104/w3d/arena/laseer_png.png', models: ['laserray'] },
  { name: 'laseer.pnglaseeralfa.gif', src: '/assets/arena104/w3d/arena/laseer_pnglaseeralfa_gif.png', models: ['laserray'] },
  { name: 'limalt.jpglimalfa.jpg', src: '/assets/arena104/w3d/arena/limalt_jpglimalfa_jpg.png', models: ['lim', 'lima', 'limb', 'limc', 'limd', 'old stuff'] },
  { name: 'ljus.png', src: '/assets/arena104/w3d/arena/ljus_png.png', models: ['new arena', 'plane.1.1', 'stolpe.4'] },
  { name: 'mina.png', src: '/assets/arena104/w3d/arena/mina_png.png', models: ['granat', 'mina', 'old stuff'] },
  { name: 'miniclip.png', src: '/assets/arena104/w3d/arena/miniclip_png.png', models: ['new arena', 'plane', 'plane.4'] },
  { name: 'missil.gif', src: '/assets/arena104/w3d/arena/missil_gif.png', models: [] },
  { name: 'nightsky.jpg', src: '/assets/arena104/w3d/arena/nightsky_jpg.png', models: ['new arena', 'skybox'] },
  { name: 'nightsky.jpg_mul1#545454', src: '/assets/arena104/w3d/arena/nightsky_jpg_mul1_545454.png', models: ['glas', 'new arena'] },
  { name: 'oil.jpg_blend0#000000oilalfa.jpg', src: '/assets/arena104/w3d/arena/oil_jpg_blend0_000000oilalfa_jpg.png', models: ['old stuff', 'olja', 'oljaa', 'oljab', 'oljac', 'oljad'] },
  { name: 'roof.png', src: '/assets/arena104/w3d/arena/roof_png.png', models: ['new arena', 'plane.1.1'] },
  { name: 'rr.pngrralfa.gif', src: '/assets/arena104/w3d/arena/rr_pngrralfa_gif.png', models: ['new arena', 'robotrage', 'robotrage.1'] },
  { name: 'streeet.png', src: '/assets/arena104/w3d/arena/streeet_png.png', models: ['new arena', 'plane.3'] },
  { name: 'stripes.png', src: '/assets/arena104/w3d/arena/stripes_png.png', models: ['new arena', 'plane.1.1'] },
  { name: 'wall1.jpg', src: '/assets/arena104/w3d/arena/wall1_jpg.png', models: ['new arena', 'plane.1.1'] },
  { name: 'wall4.jpg', src: '/assets/arena104/w3d/arena/wall4_jpg.png', models: ['new arena', 'plane.1.1'] },
  { name: 'wall5.jpg', src: '/assets/arena104/w3d/arena/wall5_jpg.png', models: ['new arena', 'plane.1.1'] },
  { name: 'wallb.png', src: '/assets/arena104/w3d/arena/wallb_png.png', models: ['new arena', 'plane.1.1'] },
  { name: 'walltopp.png', src: '/assets/arena104/w3d/arena/walltopp_png.png', models: ['new arena', 'plane.1.1'] },
  { name: 'windows.tif', src: '/assets/arena104/w3d/arena/windows_tif.png', models: ['new arena', 'sarg', 'staden'] },
];
