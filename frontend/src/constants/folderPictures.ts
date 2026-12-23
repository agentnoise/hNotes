/**
 * The artwork shipped for folder pages, in `public/art/<id>.webp` (1200 × 480).
 * All of it is out of copyright: marked CC0 by the Cleveland Museum of Art, or
 * public domain on Wikimedia Commons. Checked 2026-12-23; the same list is in
 * `public/art/SOURCES.md`.
 */
export interface FolderPicture {
  id: string;
  title: string;
  by: string;
  source: string;
}

const CMA = 'https://clevelandart.org/art/';
const WIKI = 'https://commons.wikimedia.org/wiki/File:';

export const FOLDER_PICTURES: readonly FolderPicture[] = [
  { id: 'awa-whirlpools', title: 'The Whirlpools of Awa', by: 'Utagawa Hiroshige, 1857', source: `${CMA}1930.183` },
  { id: 'berck-boats', title: 'Boats at Berck-sur-Mer', by: 'Édouard Manet, 1873', source: `${CMA}1940.534` },
  { id: 'birds-and-fruit', title: 'Still Life with Birds and Fruit', by: 'Giovanna Garzoni, about 1650', source: `${CMA}1955.140` },
  { id: 'boston-harbor', title: 'Harbor of Boston, with the City in the Distance', by: 'Fitz Henry Lane, about 1846', source: `${CMA}2004.35` },
  { id: 'cloud-study', title: 'Cloud Study', by: 'Lionel Constable, about 1850', source: `${WIKI}Lionel_Constable_-_Cloud_Study_-_Google_Art_Project.jpg` },
  { id: 'evening-snow', title: 'Evening Snow at Kambara', by: 'Utagawa Hiroshige, 1833', source: `${CMA}1985.317` },
  { id: 'florence', title: 'View of Florence', by: 'Thomas Cole, 1837', source: `${CMA}1961.39` },
  { id: 'fountain', title: 'Fountain, from a book of machines', by: 'Agostino Ramelli, 1588', source: `${WIKI}Agostino_Ramelli_Plate_184_Fountain_b1063696_643.tif` },
  { id: 'hampstead', title: 'Branch Hill Pond, Hampstead', by: 'John Constable, 1828', source: `${CMA}1972.48` },
  { id: 'kanazawa-night', title: 'Eight Views of Kanazawa at Night', by: 'Utagawa Hiroshige, 1857', source: `${CMA}1924.967` },
  { id: 'marbled-paper', title: 'Marbled endpaper', by: 'England, about 1830', source: `${WIKI}Paper_Marbling_of_England_in_1830_-_(cropped).jpg` },
  { id: 'mie-river', title: 'Yokkaichi: View of the Mie River', by: 'Utagawa Hiroshige, about 1833', source: `${CMA}1948.307` },
  { id: 'orange-lily', title: 'Orange lily, from The Botanical Magazine', by: 'London, 1807', source: `${CMA}1955.144` },
  { id: 'point-judith', title: 'Point Judith, Rhode Island', by: 'Martin Johnson Heade, 1867–68', source: `${CMA}1970.161` },
  { id: 'red-textile', title: 'Fragment of a furnishing textile', by: 'Unknown maker, 1700s or 1800s', source: `${CMA}1916.1244` },
  { id: 'schroon-mountain', title: 'View of Schroon Mountain after a Storm', by: 'Thomas Cole, 1838', source: `${CMA}1917.1335` },
  { id: 'still-life', title: 'Still Life with Fruit', by: 'Emilie Preyer, 1873', source: `${CMA}1915.723` },
  { id: 'tree-ferns', title: 'Tree ferns', by: 'Ernst Haeckel, 1904', source: `${WIKI}Haeckel_Filicinae_92.jpg` },
  { id: 'twilight', title: 'Twilight in the Wilderness', by: 'Frederic Edwin Church, 1860', source: `${CMA}1965.233` },
  { id: 'white-mountains', title: 'An October Day in the White Mountains', by: 'John Frederick Kensett, 1854', source: `${CMA}1967.5` },
  { id: 'windmill', title: 'The Storm', by: 'August Delâtre, 1871', source: `${CMA}2026.34` },
  { id: 'world-map', title: 'World map from an atlas', by: 'Gerardus Mercator, about 1595', source: `${WIKI}Atlas_Cosmographicae_(Mercator)_033.jpg` },
];
