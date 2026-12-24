/**
 * The pictures shipped for folder pages and banners, in `public/art/<id>.webp` (1200 × 480).
 * All of it is free to use: marked CC0 by the Cleveland Museum of Art, The Met
 * or the Art Institute of Chicago, public domain on Wikimedia Commons, or a
 * photo by NASA. Checked 2026-12-23; the same list is in
 * `public/art/SOURCES.md`.
 */
export interface FolderPicture {
  id: string;
  title: string;
  by: string;
  source: string;
}

const CMA = 'https://clevelandart.org/art/';
const AIC = 'https://www.artic.edu/artworks/';
const MET = 'https://www.metmuseum.org/art/collection/search/';
const NASA = 'https://images.nasa.gov/details/';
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
  // Added later. New ones go at the end: see STEADY_PICTURES.
  { id: 'album-quilt', title: 'Album Quilt', by: 'Sarah Ann Wilson, 1854', source: `${AIC}153633` },
  { id: 'aurora', title: 'Aurora from the International Space Station', by: 'NASA, Expedition 30, 2012', source: `${NASA}iss030e119777` },
  { id: 'autumn-evening', title: 'Autumn Evening with Full Moon on Musashino Plain', by: 'Japan, early 1600s', source: `${CMA}2000.4.1` },
  { id: 'celestial-map', title: 'The Celestial Map, Northern Hemisphere', by: 'Albrecht Dürer, 1515', source: `${MET}358366` },
  { id: 'earth-at-night', title: 'Earth at night from the International Space Station', by: 'NASA, Expedition 58, 2019', source: `${NASA}iss058e005282` },
  { id: 'flowers-and-curtain', title: 'Still Life with a Flower Garland and a Curtain', by: 'Adriaen van der Spelt, 1658', source: `${AIC}66042` },
  { id: 'four-seasons', title: 'Flowers and Trees of the Four Seasons', by: 'Watanabe Shikō, early to mid-1700s', source: `${CMA}2021.132.2` },
  { id: 'grande-jatte', title: 'A Sunday on La Grande Jatte', by: 'Georges Seurat, 1884–86', source: `${AIC}27992` },
  { id: 'great-wave', title: 'The Great Wave off Kanagawa', by: 'Katsushika Hokusai, 1830–33', source: `${AIC}24645` },
  { id: 'icebound', title: 'Icebound', by: 'John Henry Twachtman, about 1889', source: `${AIC}72801` },
  { id: 'map-of-rome', title: 'Map of Rome', by: 'Giovanni Battista Nolli, 1748', source: `${CMA}2020.276.11` },
  { id: 'maples-and-poems', title: 'Flowering Cherry and Autumn Maples with Poem Slips', by: 'Tosa Mitsuoki, 1654–81', source: `${AIC}127643` },
  { id: 'normandy-train', title: 'Arrival of the Normandy Train, Gare Saint-Lazare', by: 'Claude Monet, 1877', source: `${AIC}16571` },
  { id: 'paris-rain', title: 'Paris Street; Rainy Day', by: 'Gustave Caillebotte, 1877', source: `${AIC}20684` },
  { id: 'poets-garden', title: 'The Poet’s Garden', by: 'Vincent van Gogh, 1888', source: `${AIC}14586` },
  { id: 'point-paper', title: 'Pattern for a woven silk', by: 'Pierre Huilliot, 1759', source: `${AIC}71204` },
  { id: 'rocky-mountains', title: 'The Rocky Mountains, Lander’s Peak', by: 'Albert Bierstadt, 1863', source: `${MET}10154` },
  { id: 'saturn', title: 'Saturn, from the Cassini spacecraft', by: 'NASA/JPL/Space Science Institute, 2005', source: `${NASA}PIA06193` },
  { id: 'sea-mosaic', title: 'Mosaic floor with sea life', by: 'Roman, 200–230', source: `${AIC}23276` },
  { id: 'shower-below-summit', title: 'Shower Below the Summit', by: 'Katsushika Hokusai, about 1830–33', source: `${AIC}87008` },
  { id: 'strawberry-thief', title: 'Strawberry Thief', by: 'William Morris, printed about 1936', source: `${CMA}1937.696` },
  { id: 'the-bedroom', title: 'The Bedroom', by: 'Vincent van Gogh, 1889', source: `${AIC}28560` },
  { id: 'vesuvius', title: 'The Eruption of Vesuvius', by: 'Pierre-Jacques Volaire, 1771', source: `${AIC}57996` },
  { id: 'water-lily-pond', title: 'Water Lily Pond', by: 'Claude Monet, 1917–19', source: `${AIC}97933` },
];

/** Folders without a picture of their own take one of the first so many, by
 *  name. Keep this number, or those folders change their pictures. */
export const STEADY_PICTURES = 22;
