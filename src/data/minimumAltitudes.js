// ATASOFT: the published minimum-altitude sectors around the three fields
// whose charts carry them - Greater Rockford (IRFD), Perth (IPPH) and Tokyo
// (ITKO). They are the white step-down outlines printed on the enroute chart:
// each polygon is one sector and the apostrophe number is the lowest altitude
// an aircraft may be taken down to inside it. They are chart data, not a
// circle around the field, so an aircraft can be below one sector's floor and
// above its neighbour's at the same distance out.
//
// Coordinates are the map's world units - the same space as src/data/fixes.js
// and public/assets/coast.svg - read off the three reference charts against
// that same fix table, so the outlines sit exactly on the radar's own map.
// A label that falls on a shared sector edge is deliberate: the reference
// chart prints the step value on the boundary it belongs to.
//
// Drawn by drawMinimumAltitudes() in src/main.js; styled by
// #minimum-altitude-layer in public/style.css.
export default [
    {
        airport: 'IRFD',
        minimum: 1800,
        label: { x: -126.79, y: 183.58 },
        points: [
            [-121.03, 174.93],
            [-101.82, 180.7],
            [-100.38, 185.02],
            [-103.26, 197.03],
            [-115.27, 196.07],
            [-130.64, 190.78],
            [-133.04, 185.98],
            [-127.75, 176.85],
        ],
    },
    {
        airport: 'IRFD',
        minimum: 1600,
        label: { x: -128.23, y: 223.44 },
        points: [
            [-133.52, 216.24],
            [-126.79, 216.24],
            [-115.27, 219.12],
            [-112.86, 224.4],
            [-116.23, 231.61],
            [-126.79, 233.05],
            [-132.56, 228.73],
            [-135.44, 220.56],
        ],
    },
    {
        airport: 'IRFD',
        minimum: 1800,
        label: { x: -134.96, y: 258.02 },
        points: [
            [-136.48, 245.16],
            [-133.6, 245.16],
            [-124.96, 250.4],
            [-124.96, 263.72],
            [-130.25, 268.48],
            [-142.73, 267.53],
            [-148.01, 258],
            [-144.16, 246.58],
        ],
    },
    {
        airport: 'IRFD',
        minimum: 3380,
        label: { x: -75.4, y: 156.68 },
        points: [
            [-70.12, 144.67],
            [-56.19, 148.52],
            [-56.19, 164.85],
            [-59.07, 173.01],
            [-74.44, 174.93],
            [-84.53, 154.76],
        ],
    },
    {
        airport: 'IRFD',
        minimum: 2300,
        label: { x: -86.93, y: 168.21 },
        points: [
            [-90.29, 169.65],
            [-85.97, 157.64],
            [-76.84, 175.89],
            [-83.57, 183.1],
            [-88.37, 174.45],
        ],
    },
    {
        airport: 'IRFD',
        minimum: 1200,
        label: { x: -86.52, y: 198.53 },
        points: [
            [-87.41, 193.66],
            [-84.05, 195.59],
            [-81.65, 204.23],
            [-92.21, 204.23],
        ],
    },
    {
        airport: 'IRFD',
        minimum: 1800,
        label: { x: -85.56, y: 209.48 },
        points: [
            [-81.65, 207.11],
            [-78.76, 214.8],
            [-89.33, 214.8],
            [-90.77, 209.03],
        ],
    },
    {
        airport: 'IRFD',
        minimum: 1200,
        label: { x: -80.77, y: 221.38 },
        points: [
            [-87.89, 219.6],
            [-78.28, 217.68],
            [-73.96, 232.57],
            [-76.36, 237.37],
            [-83.09, 236.41],
        ],
    },
    {
        airport: 'IRFD',
        minimum: 700,
        label: { x: -63.39, y: 208.55 },
        points: [
            [-77.87, 187.11],
            [-68.27, 191.4],
            [-57.72, 217.58],
            [-70.21, 221.86],
            [-80.75, 193.3],
        ],
    },
    {
        airport: 'IRFD',
        minimum: 700,
        label: { x: -61.5, y: 226.5 },
        points: [
            [-58.68, 218.53],
            [-57.24, 218.53],
            [-54.36, 224.72],
            [-57.25, 231.85],
            [-66.37, 229],
            [-69.73, 222.81],
        ],
    },
    {
        airport: 'IPPH',
        minimum: 1100,
        label: { x: 201.26, y: -165.33 },
        points: [
            [208.49, -180.99],
            [220.95, -174.57],
            [207.69, -143.23],
            [184.38, -158.5],
            [195.23, -177.38],
        ],
    },
    {
        airport: 'IPPH',
        minimum: 2100,
        label: { x: 224, y: -155 },
        points: [
            [222.55, -173.36],
            [230.59, -161.71],
            [229.79, -151.26],
            [224.96, -136],
            [209.29, -142.42],
        ],
    },
    {
        airport: 'IPPH',
        minimum: 1700,
        label: { x: 270.36, y: -160.91 },
        points: [
            [259.66, -169.71],
            [281.24, -169.73],
            [284.15, -158.8],
            [281.29, -154.51],
            [273.63, -151.18],
            [262.6, -152.12],
            [257.78, -157.82],
        ],
    },
    {
        airport: 'IPPH',
        minimum: 1300,
        label: { x: 239.43, y: -156.49 },
        points: [
            [231.87, -161.6],
            [243.4, -156.86],
            [244.4, -143.55],
            [238.67, -136.41],
            [226.2, -135.92],
        ],
    },
    {
        airport: 'IPPH',
        minimum: 1000,
        label: { x: 238.62, y: -165.33 },
        points: [
            [234.72, -172.54],
            [243.35, -171.6],
            [248.16, -166.85],
            [243.4, -157.81],
            [231.87, -162.55],
        ],
    },
    {
        airport: 'ITKO',
        minimum: 1100,
        label: { x: -63.45, y: -408.35 },
        points: [
            [-56.67, -420.88],
            [-48.99, -420.41],
            [-46.11, -418.04],
            [-47.06, -409.96],
            [-60.49, -396.66],
            [-67.21, -393.81],
            [-74.9, -396.66],
            [-66.27, -414.71],
        ],
    },
    {
        airport: 'ITKO',
        minimum: 800,
        label: { x: -77.51, y: -375.01 },
        points: [
            [-80.17, -383.36],
            [-71.04, -379.09],
            [-70.08, -372.91],
            [-76.31, -366.74],
            [-81.59, -365.31],
            [-84.96, -368.63],
            [-84.48, -379.08],
        ],
    },
    {
        airport: 'ITKO',
        minimum: 700,
        label: { x: -105.62, y: -330.02 },
        points: [
            [-106.05, -335.38],
            [-101.73, -332.06],
            [-101.24, -324.94],
            [-105.08, -321.61],
            [-108.44, -321.61],
            [-111.33, -327.78],
        ],
    },
    {
        airport: 'ITKO',
        minimum: 600,
        label: { x: -84.74, y: -331.23 },
        points: [
            [-84.45, -339.66],
            [-81.57, -336.81],
            [-81.08, -330.17],
            [-86.36, -324.94],
            [-91.16, -325.89],
            [-90.69, -331.59],
        ],
    },
];
