/**
 * The pictures shipped for folder pages and banners, in `public/art/<id>.webp` (1200 × 480).
 * All of it is free to use: marked CC0 by the Cleveland Museum of Art, The Met
 * or the Art Institute of Chicago, public domain on Wikimedia Commons, or a
 * photo by NASA. Checked 2026-12-23 and 2026-12-27; the same list is in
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
  { id: 'acanthus', title: 'Acanthus', by: 'William Morris, designed 1876', source: `${AIC}52412` },
  { id: 'almond-blossom', title: 'Almond Blossom', by: 'Vincent van Gogh, 1890', source: `${WIKI}Vincent_van_Gogh_-_Almond_blossom_-_Google_Art_Project.jpg` },
  { id: 'andes', title: 'Heart of the Andes', by: 'Frederic Edwin Church, 1859', source: `${MET}10481` },
  { id: 'april-shower', title: 'An April Shower: a view from Binsey Ferry near Oxford', by: 'William Turner of Oxford, 1842', source: `${AIC}183043` },
  { id: 'arcueil-aqueduct', title: 'The Arcueil Aqueduct at Sceaux Railroad Crossing', by: 'Armand Guillaumin, 1874', source: `${AIC}33212` },
  { id: 'attersee', title: 'On the Attersee', by: 'Gustav Klimt, 1900', source: `${WIKI}Gustav_Klimt_-_Attersee_-_Google_Art_Project.jpg` },
  { id: 'bamboo-stream', title: 'Bamboo-Covered Stream in Spring Rain', by: 'Xia Chang, 1441', source: `${AIC}68041` },
  { id: 'basket-of-apples', title: 'The Basket of Apples', by: 'Paul Cézanne, about 1893', source: `${AIC}111436` },
  { id: 'bay-of-marseille', title: 'The Bay of Marseille, Seen from L’Estaque', by: 'Paul Cézanne, about 1885', source: `${AIC}16487` },
  { id: 'brooklyn-bridge', title: 'Brooklyn Bridge', by: 'Henry Ward Ranger, 1899', source: `${AIC}16545` },
  { id: 'butterfly-fabric', title: 'Furnishing fabric with butterflies', by: 'Lancaster Prints, 1856', source: `${AIC}9415` },
  { id: 'cat-on-a-cushion', title: 'Winter: Cat on a Cushion', by: 'Théophile-Alexandre Steinlen, 1909', source: `${AIC}51719` },
  { id: 'dandelion', title: 'Dandelion, from Köhler’s Medicinal Plants', by: 'Germany, 1887', source: `${WIKI}Taraxacum_officinale_-_K%C3%B6hler%E2%80%93s_Medizinal-Pflanzen-135.jpg` },
  { id: 'december-wood', title: 'A Spinney in December', by: 'William Fraser Garden, 1882', source: `${MET}896020` },
  { id: 'deserted-villa', title: 'Evening in Italy, the Deserted Villa', by: 'Samuel Palmer, 1845', source: `${AIC}181521` },
  { id: 'dragon-and-tiger', title: 'Tiger, from the Dragon and Tiger screens', by: 'Sesson Shūkei, about 1546–56', source: `${CMA}1959.136.2` },
  { id: 'driving-rain', title: 'Driving Rain at Shōno', by: 'Utagawa Hiroshige, 1833', source: `${CMA}1948.306` },
  { id: 'grand-canal', title: 'The Grand Canal, Venice', by: 'Canaletto, 1730s', source: `${MET}438102` },
  { id: 'harvesters', title: 'The Harvesters', by: 'Pieter Bruegel the Elder, 1565', source: `${MET}435809` },
  { id: 'herring-net', title: 'The Herring Net', by: 'Winslow Homer, 1885', source: `${AIC}25865` },
  { id: 'horse-fair', title: 'The Horse Fair', by: 'Rosa Bonheur, 1852–55', source: `${MET}435702` },
  { id: 'hummingbirds', title: 'Hummingbirds', by: 'Ernst Haeckel, 1904', source: `${WIKI}Haeckel_Trochilidae.jpg` },
  { id: 'hunters-in-the-snow', title: 'Hunters in the Snow', by: 'Pieter Bruegel the Elder, 1565', source: `${WIKI}Pieter_Bruegel_the_Elder_-_Hunters_in_the_Snow_(Winter)_-_Google_Art_Project.jpg` },
  { id: 'irises', title: 'Irises at Yatsuhashi (Eight Bridges)', by: 'Ogata Kōrin, after 1709', source: `${MET}39664` },
  { id: 'jellyfish', title: 'Jellyfish', by: 'Ernst Haeckel, 1904', source: `${WIKI}Haeckel_Discomedusae_8.jpg` },
  { id: 'jupiter', title: 'The Planet Jupiter, 1880', by: 'Étienne Léopold Trouvelot, 1881', source: `${WIKI}Trouvelot_-_Jupiter_-_1880.jpg` },
  { id: 'kitchen-utensils', title: 'Kitchen Utensils with Leeks, Fish, and Eggs', by: 'Jean-Siméon Chardin, about 1734', source: `${CMA}1980.37` },
  { id: 'longchamp', title: 'The Races at Longchamp', by: 'Édouard Manet, 1866', source: `${AIC}81533` },
  { id: 'moon-gazers', title: 'Two Men Contemplating the Moon', by: 'Caspar David Friedrich, about 1825–30', source: `${MET}438417` },
  { id: 'moths', title: 'Moths', by: 'Ernst Haeckel, 1904', source: `${WIKI}Haeckel_Tineida.jpg` },
  { id: 'mushrooms', title: 'Mushrooms', by: 'Ernst Haeckel, 1904', source: `${WIKI}Haeckel_Basimycetes.jpg` },
  { id: 'northeaster', title: 'Northeaster', by: 'Winslow Homer, 1895', source: `${MET}11130` },
  { id: 'oxbow', title: 'View from Mount Holyoke after a Thunderstorm (The Oxbow)', by: 'Thomas Cole, 1836', source: `${MET}10497` },
  { id: 'parliament-fire', title: 'The Burning of the Houses of Lords and Commons', by: 'J. M. W. Turner, 1835', source: `${CMA}1942.647` },
  { id: 'piece-of-turf', title: 'The Large Piece of Turf', by: 'Albrecht Dürer, 1503', source: `${WIKI}Albrecht_D%C3%BCrer_-_The_Large_Piece_of_Turf,_1503_-_Google_Art_Project.jpg` },
  { id: 'planetary-orbits', title: 'The orbits of the planets around the Earth', by: 'Andreas Cellarius, 1661', source: `${WIKI}Cellarius_Harmonia_Macrocosmica_-_Planisphaerium_Ptolemaicum.jpg` },
  { id: 'ponte-lugano', title: 'View of Ponte Lugano on the Anio', by: 'Giovanni Battista Piranesi, 1763', source: `${AIC}19` },
  { id: 'poppy-field', title: 'Poppy Field, Giverny', by: 'Claude Monet, 1890–91', source: `${AIC}4783` },
  { id: 'ptolemy-map', title: 'World map after Ptolemy', by: 'Ulm, 1482', source: `${WIKI}1482_Ulm_Ptolemy_World_Map.jpg` },
  { id: 'red-fuji', title: 'South Wind, Clear Sky (Red Fuji)', by: 'Katsushika Hokusai, about 1830–32', source: `${MET}36490` },
  { id: 'scholars-books', title: 'Books and Scholars’ Accoutrements', by: 'Yi Taek-gyun, late 1800s', source: `${CMA}2011.37` },
  { id: 'sea-anemones', title: 'Sea anemones', by: 'Ernst Haeckel, 1904', source: `${WIKI}Haeckel_Actiniae.jpg` },
  { id: 'sea-snails', title: 'Sea snails', by: 'Ernst Haeckel, 1904', source: `${WIKI}Haeckel_Prosobranchia.jpg` },
  { id: 'solar-eclipse', title: 'Total Eclipse of the Sun, 1878', by: 'Étienne Léopold Trouvelot, 1881', source: `${WIKI}Trouvelot_-_Total_eclipse_of_the_sun_-_1878.jpg` },
  { id: 'sphinx', title: 'Approach of the Simoom, Desert at Gizeh', by: 'Louis Haghe after David Roberts, 1849', source: `${CMA}2012.263` },
  { id: 'starry-night', title: 'The Starry Night', by: 'Vincent van Gogh, 1889', source: `${WIKI}Van_Gogh_-_Starry_Night_-_Google_Art_Project.jpg` },
  { id: 'starry-night-rhone', title: 'Starry Night over the Rhône', by: 'Vincent van Gogh, 1888', source: `${WIKI}Vincent_van_Gogh_-_Starry_Night_-_Google_Art_Project.jpg` },
  { id: 'sumida-rain', title: 'Light Rain on the Embankment of the Sumida River', by: 'Utagawa Hiroshige, about 1840', source: `${CMA}1940.988` },
  { id: 'titlark', title: 'Prairie Titlark, from The Birds of America', by: 'John James Audubon, 1830', source: `${MET}918311` },
  { id: 'view-of-delft', title: 'View of Delft', by: 'Johannes Vermeer, about 1660–61', source: `${WIKI}Vermeer-view-of-delft.jpg` },
  { id: 'winter-night', title: 'Winter Night in a Dutch Town', by: 'Jacob Cats, 1797', source: `${CMA}1965.76` },
  { id: 'wooded-slope', title: 'Wooded Slope at Unterach on the Attersee', by: 'Gustav Klimt, 1916', source: `${WIKI}Gustav_Klimt_-_Waldabhang_bei_Unterach_am_Attersee_(1916).jpg` },
  { id: 'yellow-house', title: 'The Yellow House', by: 'Vincent van Gogh, 1888', source: `${WIKI}Vincent_van_Gogh_-_The_yellow_house_(%27The_street%27).jpg` },
  { id: 'young-hare', title: 'Young Hare', by: 'Albrecht Dürer, 1502', source: `${WIKI}Albrecht_D%C3%BCrer_-_Hare,_1502_-_Google_Art_Project.jpg` },
];

/** Folders without a picture of their own take one of the first so many, by
 *  name. Keep this number, or those folders change their pictures. */
export const STEADY_PICTURES = 22;
