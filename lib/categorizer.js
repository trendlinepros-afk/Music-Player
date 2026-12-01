'use strict';
// Assigns each artist a category (genre). Lives entirely inside the app –
// nothing on disk in the music library is ever changed.
//
// Order of evidence:
//   1. Built-in list of well-known artists
//   2. Online lookup of artist tags on MusicBrainz (free, no key, 1 req/sec)
//   3. Genre tags embedded in the artist's audio files
//   4. Otherwise "Uncategorized" (you can set it yourself in the app)

const CATEGORIES = [
  'Hip-Hop', 'Rap', 'R&B', 'Pop', 'Country', 'Electronic', 'Rock', 'Alternative',
  'Metal', 'Latin', 'Reggae', 'Afrobeats', 'K-Pop', 'Jazz', 'Blues', 'Gospel',
  'Classical', 'Folk', 'Soundtrack', 'Uncategorized'
];

// keyword -> [category, weight]. Checked as substrings of lower-cased tags.
// More specific keywords come first; the first match per tag wins.
const TAG_RULES = [
  ['k-pop', 'K-Pop', 2], ['kpop', 'K-Pop', 2], ['korean', 'K-Pop', 1],
  ['afrobeat', 'Afrobeats', 2], ['afropop', 'Afrobeats', 2], ['afro', 'Afrobeats', 1], ['amapiano', 'Afrobeats', 2],
  ['reggaeton', 'Latin', 2], ['latin', 'Latin', 2], ['bachata', 'Latin', 2], ['salsa', 'Latin', 2],
  ['cumbia', 'Latin', 2], ['corrido', 'Latin', 2], ['regional mexican', 'Latin', 2], ['dembow', 'Latin', 2],
  ['dancehall', 'Reggae', 2], ['reggae', 'Reggae', 2], ['ska', 'Reggae', 1],
  ['country rap', 'Country', 1], ['country', 'Country', 2], ['bluegrass', 'Country', 2], ['americana', 'Country', 1.5],
  ['trap', 'Rap', 1.5], ['drill', 'Rap', 2], ['gangsta', 'Rap', 2], ['crunk', 'Rap', 2], ['dirty south', 'Rap', 2],
  ['southern hip hop', 'Rap', 2], ['rap', 'Rap', 1.4], ['grime', 'Rap', 1.5], ['hyphy', 'Rap', 2], ['plugg', 'Rap', 2],
  ['hip hop', 'Hip-Hop', 1.2], ['hip-hop', 'Hip-Hop', 1.2], ['hiphop', 'Hip-Hop', 1.2], ['boom bap', 'Hip-Hop', 2],
  ['conscious', 'Hip-Hop', 1.5],
  ['r&b', 'R&B', 2], ['rnb', 'R&B', 2], ['rhythm and blues', 'R&B', 2], ['neo soul', 'R&B', 2], ['neo-soul', 'R&B', 2],
  ['soul', 'R&B', 1.5], ['funk', 'R&B', 1], ['motown', 'R&B', 2], ['quiet storm', 'R&B', 2],
  ['gospel', 'Gospel', 2], ['christian', 'Gospel', 2], ['worship', 'Gospel', 2],
  ['edm', 'Electronic', 2], ['electro', 'Electronic', 2], ['house', 'Electronic', 2], ['techno', 'Electronic', 2],
  ['trance', 'Electronic', 2], ['dubstep', 'Electronic', 2], ['drum and bass', 'Electronic', 2],
  ['dance', 'Electronic', 1.2], ['big room', 'Electronic', 2], ['future bass', 'Electronic', 2], ['synthwave', 'Electronic', 2],
  ['lo-fi', 'Electronic', 1], ['ambient', 'Electronic', 1],
  ['metal', 'Metal', 2], ['metalcore', 'Metal', 2], ['hardcore', 'Metal', 1],
  ['indie', 'Alternative', 1.5], ['alternative', 'Alternative', 1.5], ['emo', 'Alternative', 1.5], ['grunge', 'Alternative', 2],
  ['shoegaze', 'Alternative', 2], ['pop punk', 'Rock', 2], ['punk', 'Rock', 1.5],
  ['rock', 'Rock', 1.5],
  ['jazz', 'Jazz', 2], ['swing', 'Jazz', 1], ['bebop', 'Jazz', 2],
  ['blues', 'Blues', 2],
  ['classical', 'Classical', 2], ['orchestra', 'Classical', 2], ['baroque', 'Classical', 2], ['opera', 'Classical', 2],
  ['piano', 'Classical', 0.5],
  ['soundtrack', 'Soundtrack', 2], ['score', 'Soundtrack', 1], ['video game', 'Soundtrack', 2], ['musical', 'Soundtrack', 1],
  ['folk', 'Folk', 2], ['singer-songwriter', 'Folk', 1], ['acoustic', 'Folk', 0.7],
  ['pop', 'Pop', 1.3], ['boy band', 'Pop', 2], ['girl group', 'Pop', 1.5], ['teen', 'Pop', 0.5]
];

// Well-known artists. Keys are normalized (lowercase letters/digits only).
const SEED = {
  'Rap': ['21savage', '50cent', '42dugg', 'lilbaby', 'lildurk', 'futurе', 'future', 'youngthug', 'gunna', 'migos',
    'quavo', 'offset', 'takeoff', 'travisscott', 'lilwayne', 'nickiminaj', 'cardib', 'megantheestallion', 'dababy',
    'rodwave', 'nba youngboy', 'nbayoungboy', 'youngboyneverbrokeagain', 'kodakblack', 'polog', 'moneybaggyo',
    'pooh shiesty', 'poohshiesty', 'popsmoke', 'kingvon', 'fivio foreign', 'fivioforeign', 'centralcee', 'glorilla',
    'latto', 'saweetie', 'cityGirls', 'citygirls', 'yo gotti', 'yogotti', 'gucci mane', 'guccimane', 'jeezy',
    'youngjeezy', 'ti', 'rickross', 'meekmill', 'lilyachty', 'playboicarti', 'liluzivert', 'trippieredd',
    'juicewrld', 'xxxtentacion', 'skimask', 'skimasktheslumpgod', 'denzelcurry', 'tee grizzley', 'teegrizzley',
    'babyface ray', 'babyfaceray', 'peezy', 'sada baby', 'sadababy', 'icewearvezzo', 'blacc zacc',
    'est gee', 'estgee', 'bigxthaplug', 'that mexican ot', 'thatmexicanot', 'sexyred', 'sexyyred', 'kenny muney',
    'kennymuney', 'key glock', 'keyglock', 'youngdolph', 'bigmoochiegrape', 'finesse2tymes', 'boosie',
    'boosiebadazz', 'webbie', 'lilboosie', 'nle choppa', 'nlechoppa', 'blac youngsta', 'blacyoungsta',
    'lilkeed', 'yeat', 'kencarson', 'destroylonely', '2rare', '2fithyricky', 'lilharold', '21lilharold',
    '41world', '4shootersonly', 'acebooogie', 'aceboogie', 'jackharlow', 'eminem', 'dmx', 'lilkim', 'tupac',
    '2pac', 'notoriousbig', 'biggie', 'snoopdogg', 'icecube', 'nwa', 'eazye', 'drdre', 'thegame', 'bigsean',
    'tyga', 'yg', 'ddosama', 'kayflock', 'sheff g', 'sheffg', 'sleepyhallow', 'bizzy banks', 'bizzybanks',
    'lilmabu', 'kyle richh', 'kylerichh', 'jenn carter', 'tdot illdude', 'ceechynaa', 'cash cobain', 'cashcobain',
    'bossmandlow', 'lilpump', 'smokepurpp', 'bluefacebaby', 'blueface', 'shordie shordie', 'tokischa'],
  'Hip-Hop': ['kendricklamar', 'jcole', 'drake', 'kanyewest', 'kanye', 'ye', 'jayz', 'nas', 'asaprocky', 'asapferg',
    'tylerthecreator', 'childishgambino', 'logic', 'macmiller', 'chancetherapper', 'joeybadass', 'schoolboyq',
    'abrsoul', 'isaiahrashad', 'vincestaples', 'earlsweatshirt', 'runthejewels', 'outkast', 'missyelliott',
    'commonsense', 'common', 'mosdef', 'yasiinbey', 'talibkweli', 'lupefiasco', 'kidcudi', 'wale', 'fabolous',
    'armaniwhite', 'jidenna', 'jid', 'dreamville', 'bas', 'cordae', 'russ', 'nf', 'dababy2', 'pharrell',
    'thefugees', 'fugees', 'wutangclan', 'methodman', 'busta rhymes', 'bustarhymes', 'atribecalledquest',
    'deLasoul', 'delasoul', 'theroots', 'blackstar', 'mfdoom', 'madvillain', 'westsidegunn', 'conwaythemachine',
    'bennythebutcher', 'griselda', 'freddiegibbs', 'pushat', 'pusha t', 'clipse', 'rapsody', 'noname',
    'smino', 'saba', 'baby keem', 'babykeem', 'dojacat2', 'flatbushzombies', 'ab soul', 'lilnasx', 'jaden'],
  'R&B': ['arilennox', 'sza', 'summerwalker', 'jhenéaiko', 'jheneaiko', 'brentfaiyaz', 'danielcaesar', 'hersband',
    'her', 'giveon', 'chrisbrown', 'usher', 'beyonce', 'rihanna', 'aliciakeys', 'theweeknd', 'frankocean',
    'khalid', 'kehlani', 'tinashe', 'ella mai', 'ellamai', 'jazmine sullivan', 'jazminesullivan', 'lucky daye',
    'luckydaye', 'snoh aalegra', 'snohaalegra', 'normani', 'victoria monet', 'victoriamonet', 'muni long',
    'munilong', 'coco jones', 'cocojones', 'tems', 'chloebailey', 'chloexhalle', 'bryson tiller', 'brysontiller',
    'partynextdoor', '6lack', 'tory lanez', 'torylanez', 'trey songz', 'treysongz', 'ne-yo', 'neyo', 'mariahcarey',
    'whitneyhouston', 'janetjackson', 'mary j blige', 'maryjblige', 'erykahbadu', 'dangelo', 'maxwell',
    'anitabaker', 'luthervandross', 'boyz ii men', 'boyziimen', 'tlc', 'destinyschild', 'aaliyah', 'brandy',
    'monica', 'ashanti', 'keyshiacole', 'jagged edge', 'jaggededge', 'jodeci', 'ginuwine', 'tank', 'jacquees',
    'ymtk', 'teyanataylor', 'kirkfranklin2', 'lizzo', 'andersonpaak', 'silksonic', 'brunomars2', 'daniel caesar',
    'ravyn lenae', 'ravynlenae', 'kali uchis', 'kaliuchis', 'mariahthescientist', 'mariah the scientist',
    'dvsn', 'majid jordan', 'majidjordan', 'leon thomas', 'leonthomas', 'sammiewholestory', 'sammie',
    'chrisette michele', 'jamie foxx', 'jamiefoxx', 'johnlegend', 'ledisi', 'fantasia', 'jenniferhudson',
    'kelly rowland', 'kellyrowland', 'ciara', 'omarion', 'marioh', 'mario'],
  'Pop': ['arianagrande', 'taylorswift', 'billieeilish', 'oliviarodrigo', 'dualipa', 'edsheeran', 'harrystyles',
    'justinbieber', 'selenagomez', 'katyperry', 'ladygaga', 'brunomars', 'shawnmendes', 'camilacabello',
    'sabrinacarpenter', 'charlixcx', 'doja cat', 'dojacat', 'postmalone', 'theChainsmokers', 'maroon5',
    'onerepublic', 'imaginedragons', 'onedirection', 'niallhoran', 'zaynmalik', 'zayn', 'louistomlinson',
    'littlemix', 'fifthharmony', 'jonasbrothers', 'nickjonas', 'demilovato', 'mileycyrus', 'britneyspears',
    'christinaaguilera', 'pink', 'kellyclarkson', 'adele', 'samsmith', 'lewiscapaldi', 'sia', 'meghantrainor',
    'charlieputh', 'tatemcrae', 'chappellroan', 'gracieabrams', 'conan gray', 'conangray', 'troyesivan',
    'halsey', 'lorde', 'avamax', 'bebe rexha', 'beberexha', 'zara larsson', 'zaralarsson', 'jessie j', 'jessiej',
    'rita ora', 'ritaora', 'ellie goulding', 'elliegoulding', 'michael jackson', 'michaeljackson', 'madonna',
    'backstreetboys', 'nsync', 'justintimberlake', 'gwenstefani', 'fergie', 'blackeyedpeas', 'pitbull',
    'flo rida', 'florida', 'jasonderulo', 'lizzo2', 'benson boone', 'bensonboone', 'teddy swims', 'teddyswims',
    'alexwarren', 'raye', 'tylа', 'tyla', 'lauv', 'jeremy zucker', 'gayle', 'madisonbeer', 'aliciaa', 'weeknd2'],
  'Rock': ['5sos', '5secondsofsummer', 'foofighters', 'greenday', 'blink182', 'fallOutboy', 'falloutboy',
    'paramore', 'myChemicalRomance', 'mychemicalromance', 'linkinpark', 'redhotchilipeppers', 'nirvana2',
    'queen', 'thebeatles', 'beatles', 'therollingstones', 'rollingstones', 'ledzeppelin', 'acdc', 'aerosmith',
    'bonjovi', 'gunsnroses', 'journey', 'eagles', 'fleetwoodmac', 'thekillers', 'arcticmonkeys', 'thestrokes',
    'kingsofleon', 'thewhitestripes', 'theblackkeys', 'muse', 'coldplay', 'u2', 'thepolice', 'nickelback',
    'shinedown', 'threedaysgrace', 'breakingbenjamin', 'daughtry', 'mgk', 'machinegunkelly', 'yungblud',
    'allTimeLow', 'alltimelow', 'simpleplan', 'goodcharlotte', 'sum41', 'avrillavigne', 'theoffspring',
    'creedenceclearwaterrevival', 'ccr', 'lynyrdskynyrd', 'tompetty', 'brucespringsteen', 'billyjoel',
    'eltonjohn', 'davidbowie', 'pinkfloyd', 'thedoors', 'jimihendrix', 'måneskin', 'maneskin', 'gretavanfleet'],
  'Alternative': ['twentyonepilots', 'panicatthedisco', 'theneighbourhood', 'cagetheelephant', 'glassanimals',
    'tameimpala', 'the1975', 'boygenius', 'phoebebridgers', 'lanadelrey', 'mitski', 'hozier', 'radiohead',
    'nirvana', 'pearljam', 'soundgarden', 'thesmiths', 'thecure', 'gorillaz', 'fostherthepeople',
    'fosterthepeople', 'mgmt', 'vampireweekend', 'beachhouse', 'wallows', 'clairo', 'beabadoobee', 'rexorangecounty',
    'stevelacy', 'djo', 'mac demarco', 'macdemarco', 'cigarettesaftersex', 'deftones', 'weezer', 'modestmouse',
    'bonIver', 'boniver', 'lordhuron', 'thelumineers', 'mumfordandsons', 'florenceandthemachine', 'portugaltheman',
    'ajr', 'bastille', 'thescore', 'nf2', 'sleeptoken'],
  'Metal': ['metallica', 'slipknot', 'megadeth', 'ironmaiden', 'blacksabbath', 'pantera', 'slayer', 'systemofadown',
    'korn', 'disturbed', 'avengedsevenfold', 'bringmethehorizon', 'architects', 'gojira', 'ghost', 'tool',
    'fivefingerdeathpunch', 'rammstein', 'lambofgod', 'motionlessinwhite', 'badomens', 'knocked loose', 'knockedloose'],
  'Country': ['alabama', 'alabamaband', 'morganwallen', 'lukecombs', 'zachbryan', 'chrisstapleton', 'lukebryan',
    'jasonaldean', 'kennychesney', 'garthbrooks', 'georgestrait', 'carrieunderwood', 'mirandalambert',
    'blakeshelton', 'tim mcgraw', 'timmcgraw', 'faithhill', 'shaniatwain', 'dollyparton', 'johnnycash',
    'willienelson', 'reba', 'rebamcentire', 'tobykeith', 'alanjackson', 'brooksanddunn', 'kanebrown',
    'samhunt', 'thomasrhett', 'floridageorgialine', 'dariusrucker', 'ericchurch', 'keithurban', 'oldDominion',
    'olddominion', 'danandshay', 'lainey wilson', 'laineywilson', 'jellyroll', 'baileyzimmerman', 'hardy',
    'cody johnson', 'codyjohnson', 'parkermccollum', 'tylerchilders', 'sturgillsimpson', 'colterwall',
    'kaceymusgraves', 'maren morris', 'marenmorris', 'ladya', 'ladyantebellum', 'ladyaband', 'rascalflatts',
    'zacbrownband', 'tracyLawrence', 'tracylawrence', 'chris young', 'chrisyoung', 'cole swindell', 'coleswindell',
    'dylanscott', 'russelldickerson', 'jordandavis', 'megan moroney', 'meganmoroney', 'warrenzeiders',
    'oliveranthony', 'shaboozey', 'riley green', 'rileygreen', 'nate smith', 'natesmith', 'ella langley',
    'ellalangley', 'gabby barrett', 'gabbybarrett', 'brettyoung', 'brett eldredge', 'bretteldredge'],
  'Electronic': ['alanwalker', 'marshmello', 'calvinharris', 'davidguetta', 'aviciі', 'avicii', 'tiesto',
    'martingarrix', 'zedd', 'kygo', 'diplo', 'majorlazer', 'skrillex', 'deadmau5', 'illenium', 'thechainsmokers',
    'chainsmokers', 'swedishhousemafia', 'daftpunk', 'odesza', 'porterrobinson', 'madeon', 'flume', 'disclosure',
    'fredagain', 'fred again', 'rufusdusol', 'kaskade', 'armin van buuren', 'arminvanbuuren', 'hardwell',
    'steveaoki', 'dimitrivegasandlikemike', 'afrojack', 'nickyromero', 'alesso', 'axwell', 'sebastianingrosso',
    'robinschulz', 'lostfrequencies', 'felixjaehn', 'jonasblue', 'cleanbandit', 'galantis', 'gryffin', 'seven lions',
    'sevenlions', 'excision', 'subtronics', 'griz', 'bassnectar', 'zhu', 'kaytranada', 'thechemicalbrothers',
    'theprodigy', 'fatboyslim', 'moby', 'aphextwin', 'justice', 'cascada', 'basshunter', 'dvbbs', 'nghtmre',
    'slander', 'rlgrime', 'whethan', 'louisthechild', 'cashmerecat', 'lido', 'mesto', 'tchami', 'malaa', 'fisher',
    'johnsummit', 'dom dolla', 'domdolla', 'chrislake', 'meduza', 'acraze', 'peggygou', 'skrillex2', 'tokyomachine'],
  'Latin': ['badbunny', 'jbalvin', 'daddyyankee', 'ozuna', 'karolg', 'anuelaa', 'maluma', 'rauwalejandro', 'feid',
    'peso pluma', 'pesopluma', 'shakira', 'romeosantos', 'aventura', 'marcanthony', 'enriqueiglesias', 'rosalia',
    'becky g', 'beckyg', 'nattinatasha', 'myketowers', 'sech', 'jhayco', 'eladiocarrion', 'quevedo', 'bizarrap',
    'grupofrontera', 'fuerzaregida', 'juniorh', 'natanaelcano', 'carinleon', 'eslabonarmado', 'nickyjam', 'wisin',
    'yandel', 'donomar', 'selena', 'vicentefernandez', 'luismiguel', 'young miko', 'youngmiko'],
  'Reggae': ['bobmarley', 'damianmarley', 'seanpaul', 'shaggy', 'vybzkartel', 'popcaan', 'buju banton', 'bujubanton',
    'beenieman', 'chronixx', 'koffee', 'protoje', 'shenseea', 'spice', 'skillibeng', 'ub40', 'sublime',
    'rebelution', 'stickfigure', 'slightly stoopid', 'slightlystoopid', 'jah cure', 'jahcure', 'peterTosh', 'petertosh'],
  'Afrobeats': ['burnaboy', 'wizkid', 'davido', 'rema', 'asake', 'ayrastarr', 'omahlay', 'fireboydml', 'ckay',
    'tiwasavage', 'mr eazi', 'mreazi', 'kizzdaniel', 'olamide', 'pheelz', 'blackSherif', 'blacksherif', 'stonebwoy',
    'tylaa', 'uncle waffles', 'unclewaffles'],
  'K-Pop': ['bts', 'blackpink', 'twice', 'straykids', 'newjeans', 'seventeen', 'exo', 'redvelvet', 'itzy', 'aespa',
    'lesserafim', 'ive', 'txt', 'tomorrowxtogether', 'enhypen', 'ateez', 'nct', 'nct127', 'nctdream', 'gidle',
    'jungkook', 'jimin', 'lisa', 'jennie', 'rose', 'bigbang', 'psy', 'illit', 'babymonster'],
  'Gospel': ['kirkfranklin', 'mavericcitymusic', 'maverickcitymusic', 'elevationworship', 'hillsongworship',
    'hillsong', 'tashacobbsleonard', 'cece winans', 'cecewinans', 'tamela mann', 'tamelamann', 'fredhammond',
    'marvinsapp', 'israelhoughton', 'yolandaadams', 'donniemcclurkin', 'lecrae', 'tobymac', 'forking', 'forkingandcountry',
    'for king country', 'chris tomlin', 'christomlin', 'lauren daigle', 'laurendaigle', 'bethelmusic', 'brandon lake',
    'brandonlake', 'jonathanmcreynolds', 'koryn hawthorne', 'korynhawthorne', 'tye tribbett', 'tyetribbett'],
  'Jazz': ['milesdavis', 'johncoltrane', 'louisarmstrong', 'ellafitzgerald', 'billieholiday', 'dukeellington',
    'franksinatra', 'nina simone', 'ninasimone', 'theloniousmonk', 'charlieparker', 'herbiehancock', 'normjones',
    'norahjones', 'michaelbuble', 'kamasiwashington', 'robertglasper', 'esperanzaspalding', 'gregory porter',
    'gregoryporter', 'dianakrall', 'kennyg', 'chetbaker', 'davebrubeck', 'laufey'],
  'Blues': ['bbking', 'muddywaters', 'stevieraYvaughan', 'stevierayvaughan', 'johnleehooker', 'howlinwolf',
    'etta james', 'ettajames', 'garyclarkjr', 'joebonamassa', 'buddyguy', 'christoneingramkingfish', 'kingfish'],
  'Classical': ['mozart', 'beethoven', 'bach', 'chopin', 'vivaldi', 'tchaikovsky', 'debussy', 'ludovicoeinaudi',
    'yiruma', 'langlang', 'yoyoma', 'andreabocelli', 'maxrichter', 'olafurarnalds', '2cellos', 'thepianoguys'],
  'Folk': ['noahkahan', 'bobdylan', 'simonandgarfunkel', 'johnmayer', 'jamestaylor', 'joni mitchell', 'jonimitchell',
    'thecivilwars', 'iron and wine', 'ironandwine', 'fleetfoxes', 'gregoryalanisakov', 'hozier2', 'thepaperkites',
    'vancejoy', 'thehead and the heart', 'theheadandtheheart', 'dispatch', 'jackjohnson', 'benhoward'],
  'Soundtrack': ['hanszimmer', 'johnwilliams', 'ludwiggoransson', 'howardshore', 'danny elfman', 'dannyelfman',
    'disney', 'broadwaycast', 'originalbroadwaycast', 'hamilton', 'lin manuel miranda', 'linmanuelmiranda',
    'joehisaishi', 'kojikondo', 'toby fox', 'tobyfox', 'c418']
};

function normalize(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '');
}

// Clean up YouTube-style channel names: "ACE BOOGIE - Topic", "42 dugg Music", "DrakeVEVO", "4 Shooters Only™"
function cleanArtistName(folder) {
  let s = String(folder || '');
  s = s.replace(/[™®©#]/g, ' ');
  s = s.replace(/\s*-\s*topic\s*$/i, '');
  s = s.replace(/vevo\s*$/i, '');
  s = s.replace(/\s+(official|music|tv|channel|official channel|officialmusic|records|ent|entertainment)\s*$/i, '');
  s = s.replace(/\s+(official|music)\s*$/i, '');
  s = s.replace(/\s+band$/i, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s || String(folder || '').trim();
}

const SEED_INDEX = new Map();
for (const [cat, names] of Object.entries(SEED)) {
  for (const n of names) {
    const k = normalize(n);
    if (k && !SEED_INDEX.has(k)) SEED_INDEX.set(k, cat);
  }
}

function seedLookup(folderName) {
  const candidates = [normalize(folderName), normalize(cleanArtistName(folderName))];
  for (const c of candidates) {
    if (c && SEED_INDEX.has(c)) return SEED_INDEX.get(c);
  }
  // Prefix match for things like "ASAPROCKYUPTOWN" or "BrysonTillerVEVO"
  const c = candidates[1] || candidates[0];
  if (c && c.length >= 5) {
    let best = null;
    for (const [k, cat] of SEED_INDEX) {
      if (k.length >= 6 && c.startsWith(k) && (!best || k.length > best.k.length)) best = { k, cat };
    }
    if (best) return best.cat;
  }
  return null;
}

// tags: [{ name, count }]  -> category or null
function categoryFromTags(tags) {
  const scores = {};
  for (const t of tags || []) {
    const name = String(t.name || '').toLowerCase().trim();
    if (!name) continue;
    const weightBase = Math.max(1, Number(t.count) || 1);
    for (const [kw, cat, w] of TAG_RULES) {
      if (name.includes(kw)) {
        scores[cat] = (scores[cat] || 0) + w * weightBase;
        break;
      }
    }
  }
  // Hip-hop artists tagged with lots of trap/drill/rap lean "Rap"; keep Hip-Hop otherwise.
  let best = null;
  for (const [cat, s] of Object.entries(scores)) {
    if (!best || s > best.s) best = { cat, s };
  }
  return best ? best.cat : null;
}

// ---------- MusicBrainz online lookup ----------
const UA = 'MusicPlayerApp/1.0 ( https://github.com/trendlinepros-afk/music-player )';
let lastRequest = 0;

async function mbLookup(artistName) {
  const wait = 1100 - (Date.now() - lastRequest);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastRequest = Date.now();
  const q = encodeURIComponent(`artist:"${artistName.replace(/"/g, '')}"`);
  const url = `https://musicbrainz.org/ws/2/artist/?query=${q}&fmt=json&limit=5`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: ctrl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const target = normalize(artistName);
    const artists = (data.artists || []).filter(a => (a.score || 0) >= 85);
    // Prefer exact name match, then highest score that actually has tags
    artists.sort((a, b) => {
      const ae = normalize(a.name) === target ? 1 : 0;
      const be = normalize(b.name) === target ? 1 : 0;
      if (ae !== be) return be - ae;
      const at = (a.tags || []).length ? 1 : 0;
      const bt = (b.tags || []).length ? 1 : 0;
      if (at !== bt) return bt - at;
      return (b.score || 0) - (a.score || 0);
    });
    const hit = artists.find(a => (a.tags || []).length);
    return { ok: true, tags: hit ? hit.tags : [] };
  } catch (e) {
    return { ok: false, tags: [] };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {string} folderName  artist folder name
 * @param {string[]} fileGenres genre strings read from the artist's audio files
 * @param {{online:boolean}} opts
 * @returns {Promise<{category:string, source:string, retry:boolean}>}
 */
async function categorizeArtist(folderName, fileGenres, opts = {}) {
  const seeded = seedLookup(folderName);
  if (seeded) return { category: seeded, source: 'built-in', retry: false };

  let networkFailed = false;
  if (opts.online !== false) {
    const res = await mbLookup(cleanArtistName(folderName));
    if (res.ok) {
      const cat = categoryFromTags(res.tags);
      if (cat) return { category: cat, source: 'musicbrainz', retry: false };
    } else {
      networkFailed = true;
    }
  }

  const fromFiles = categoryFromTags((fileGenres || []).map(g => ({ name: g, count: 1 })));
  if (fromFiles) return { category: fromFiles, source: 'file tags', retry: networkFailed };

  return { category: 'Uncategorized', source: 'none', retry: networkFailed };
}

module.exports = { CATEGORIES, categorizeArtist, categoryFromTags, seedLookup, cleanArtistName, normalize };
