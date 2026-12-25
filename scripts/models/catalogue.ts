/** What there is to export: ids, names and what each is based on. The builders are in builders.ts. */
export interface Entry { id: string; name: string; note: string }
export interface Group { id: string; title: string; text: string; items: Entry[]; /** Contact sheet: columns. */ sheet?: number; /** Which get a picture of their own (default: all). */ singles?: string[]; /** The files come from somewhere else: only take their pictures. */ given?: boolean }
const e = (id: string, name: string, note: string): Entry => ({ id, name, note });

export const GROUPS: Group[] = [
  {
    id: 'vehicles', title: 'Vehicles you can drive', text: 'The player\'s garage: full bodies with cabins, lamps, plates, wheels on their own axles and a driver you can delete.', sheet: 5,
    items: [
      e('chhotu', 'Naruti 800', 'The small 1980s hatchback that put India on wheels'),
      e('tuktuk', 'Gajaj RE Compact', 'The green and yellow CNG auto rickshaw'),
      e('bullet', 'Koyal Enfield Classic 350', 'The thumping single-cylinder classic motorcycle, with a rider'),
      e('dabba', 'Naruti Omni', 'The boxy sliding-door van'),
      e('wagonr', 'Naruti Wagon R', 'The tall family hatchback'),
      e('dzire', 'Naruti Dzire', 'The compact sedan every cab company runs'),
      e('bijli', 'Bata Tiago EV', 'The small electric hatchback'),
      e('ertiga', 'Naruti Ertiga', 'The seven-seat people carrier'),
      e('badshah', 'Gonda City', 'The mid-size sedan'),
      e('nexon', 'Bata Nexon', 'The compact SUV with the sloping roof'),
      e('creta', 'Byundai Creta', 'The mid-size SUV'),
      e('shera', 'Nahindra Scorpio-N', 'The big body-on-frame SUV'),
      e('thar', 'Nahindra Thar', 'The three-door off-roader'),
      e('fortuner', 'Royota Fortuner', 'The large ladder-frame SUV'),
      e('toofan', 'Wolkswagen Polo GTI', 'The hot hatchback'),
      e('kitsune', 'Royota GR86', 'The rear-drive sports coupe'),
      e('aandhi', 'Gord Mustang GT', 'The V8 muscle car'),
      e('raftaar', 'Bamborghini Huracán', 'The mid-engined V10 supercar'),
      e('armado', 'Nahindra Armado', 'The light armoured vehicle with a roof gun; turret and gun are separate nodes'),
      e('beast', 'Badillac The Beast', 'The armoured presidential limousine'),
      e('f1', 'Gerrari SF-25', 'The 2025 single-seater'),
      e('arjun', 'BRDO Arjun Mk1A', 'The main battle tank; turret, gun and running gear are separate nodes'),
    ],
  },
  {
    id: 'parts', title: 'Garage parts', text: 'Wheels and rear aero from the garage, on their own. Wheels turn round x, with the outer face towards +x; they stand on the ground, so their hub is half their height up. The spoilers are shaped to the hatchback they were taken from (vehicles/toofan.glb).', sheet: 5, singles: [],
    items: [
      e('rim-mesh', 'Mesh wheel', 'Crossed thin spokes, with tyre and brake disc'), e('rim-steelie', 'Steel wheel', 'Plain pressed steel wheel'), e('rim-turbine', 'Turbine wheel', 'Swept-blade wheel'),
      e('rim-split-spoke', 'Split-spoke wheel', 'Paired-spoke alloy'), e('rim-five-spoke', 'Five-spoke wheel', 'Classic five-spoke alloy'),
      e('spoiler-lip', 'Lip spoiler', 'Low lip for the roof edge'), e('spoiler-ducktail', 'Ducktail', 'Upswept ducktail'), e('spoiler-gt-wing', 'Swan-neck GT wing', 'Wing hung from above on swan-neck mounts'), e('spoiler-pedestal', 'Pedestal wing', 'Wing on two pedestals'),
      e('gang-suv-kit', 'SUV bull bar and lamp rack', 'Steel bull bar, side steps and roof lamps, sized for vehicles/fortuner.glb'),
    ],
  },
  {
    id: 'traffic', title: 'City traffic', text: 'Light models for filling a street. Change the colour of the "paint" material to repaint one.', sheet: 4, singles: ['bus', 'auto', 'erick', 'cyclerick', 'thela', 'chaat'],
    items: [
      e('car', 'Sedan', 'The Dzire, simplified'), e('taxi', 'Yellow taxi', 'The same sedan in taxi yellow'), e('hatch', 'Hatchback', 'The Wagon R, simplified'), e('suv', 'SUV', 'The Creta, simplified'), e('mpv', 'People carrier', 'The Ertiga, simplified'), e('van', 'Van', 'The Omni, simplified'),
      e('auto', 'Auto rickshaw', 'Three-wheeler with its driver'), e('erick', 'E-rickshaw', 'Battery rickshaw with its driver and passengers'), e('bus', 'City bus', 'Low-floor Delhi city bus'), e('tempo', 'Tempo', 'Small goods carrier'),
      e('bike', 'Motorcycle', 'Commuter motorcycle and rider'), e('cyclerick', 'Cycle rickshaw', 'Pedal rickshaw with its puller'), e('thela', 'Vegetable cart', 'Hand cart loaded with vegetables, and its vendor'), e('chaat', 'Chaat cart', 'Street food cart, and its vendor'),
    ],
  },
  {
    id: 'people', title: 'People', text: 'Rigged with a 13-bone skeleton (hips, spine, head, arms, legs, feet), arms at the sides. No animations are included. Skin, face, top, bottom, hair, accent and shoes are separate materials sharing one small picture for shades and folds, so clothes can be recoloured (the skin and hair of the face are in its picture).', sheet: 5, singles: ['saree', 'sikh', 'gang-boss', 'gang-street'],
    items: [
      e('man', 'Man', 'Shirt and trousers'), e('kurta', 'Man in kurta', 'Kurta pyjama'), e('salwar', 'Woman in salwar kameez', 'Salwar kameez with a dupatta'), e('saree', 'Woman in saree', 'Draped saree and blouse'), e('sikh', 'Sikh man', 'Turban and beard'),
      e('elder', 'Old man', 'Kurta, white hair and glasses'), e('gang-boss', 'Gang boss', 'Dinner suit, scarf and gold pistol'), e('gang-suit', 'Gangster in a suit', 'Dinner suit and pistol'), e('gang-street', 'Street gangster', 'Vest and dhoti, with a lathi'), e('gang-band', 'Street gangster with a headband', 'Vest and dhoti, with a country pistol'),
    ],
  },
  {
    id: 'animals', title: 'Animals', text: 'Street animals in a standing pose, coats painted into a texture. They have no skeleton.', sheet: 3, singles: ['cow-zebu', 'dog-indie'],
    items: [
      e('cow-zebu', 'White zebu cow', 'The humped street cow of north India'), e('cow-patched', 'Patched cow', 'The same cow with a patched coat'), e('cow-grey', 'Grey zebu cow', 'Darker over the hump, neck and knees'),
      e('dog-indie', 'Street dog', 'The Indian pariah dog'), e('dog-patched', 'Patched street dog', 'Tan and white coat'), e('dog-black', 'Black and tan dog', 'Dark coat with tan legs'),
    ],
  },
  {
    id: 'props', title: 'Street furniture', text: 'What lines the roads. Sizes are real.', sheet: 5, singles: ['tree', 'stall', 'metro-entrance', 'ramp', 'city-wall-bastion'],
    items: [
      e('tree', 'Tree', 'Street tree with leaf cards'), e('shrub', 'Shrub', 'Hedge or median planting'), e('rock', 'Rock', 'Boulder; sink it into the ground a little'), e('guard', 'Tree guard', 'Iron cage that protects a young tree'),
      e('streetlight', 'Street light', 'Single-arm street light'), e('pole', 'Electricity pole', 'Concrete pole with cross-arms'), e('signal', 'Traffic signal', 'Post, head and lenses'), e('bollard', 'Bollard', 'Footpath bollard'),
      e('booth', 'Traffic police booth', 'Traffic police cabin with a striped umbrella'), e('stall', 'Chai stall', 'Tea stall under a tarpaulin'), e('awning', 'Shop awning', 'Corrugated sheet over a shop front'), e('ac', 'AC outdoor unit', 'Split-AC outdoor unit'), e('tank', 'Water tank', 'Black rooftop water tank'),
      e('ramp', 'Stunt ramp', 'Steel jump ramp with hazard bands'), e('metro-entrance', 'Metro entrance', 'Stairwell, canopy and board'), e('metro-sign', 'Metro sign', 'Station sign on a pole'), e('city-wall', 'City wall', 'Stretch of sandstone wall'), e('city-wall-bastion', 'Wall bastion', 'Octagonal bastion with a domed pavilion'),
    ],
  },
  {
    id: 'trains', title: 'Trains', text: 'Rolling stock of the metro and the main line, at real size. Each car is one mesh with one painted picture; the lamps and lit signs are in a second one.', sheet: 4, singles: ['metro-cab', 'loco'],
    items: [
      e('metro-cab', 'Metro driving car', 'Steel end car of the Blue, Yellow and Red Lines, 21.3 m'), e('metro', 'Metro car', 'Middle car with four doors a side'), e('metro-cab-violet', 'Metro driving car, Violet Line', 'The later steel type, with one wide windscreen'), e('metro-cab-magenta', 'Metro driving car, Magenta Line', 'The driverless type with a black mask'), e('metro-cab-airport', 'Airport line driving car', 'White, with a dark window band and red arcs'),
      e('loco', 'Electric locomotive', 'Six-axle main-line locomotive with two pantographs'), e('coach', 'Railway coach', 'Air-conditioned main-line coach, red over grey'), e('power-car', 'Generator car', 'The louvred car at the end of a coach train'), e('express-cab', 'Express driving car', 'White and blue self-propelled express'), e('express', 'Express car', 'Middle car of the express'),
      e('open-wagon', 'Open wagons', 'A pair of open wagons with coal'), e('tank-wagon', 'Tank wagons', 'A pair of oil tank wagons'), e('guard-van', 'Guard\'s van', 'A wagon and the guard\'s van that ends a goods train'),
    ],
  },
  {
    id: 'landmarks', title: 'Landmarks', text: 'Delhi\'s monuments at real size, built on their OpenStreetMap footprints. The front faces +z.', sheet: 4,
    items: [
      e('lahori-gate', 'Lahori Gate, Red Fort', 'The main gate of the Red Fort'), e('red-fort-wall', 'Red Fort wall', 'A stretch of the fort wall with two towers'), e('jama-masjid', 'Jama Masjid', 'Shah Jahan\'s congregational mosque'),
      e('india-gate', 'India Gate', 'The war memorial arch'), e('india-gate-canopy', 'India Gate canopy', 'The sandstone canopy behind the arch'), e('humayuns-tomb', 'Humayun\'s Tomb', 'The Mughal garden tomb of 1570'),
      e('gurdwara-sis-ganj', 'Gurdwara Sis Ganj Sahib', 'The gurdwara in Chandni Chowk'), e('gurdwara-bangla-sahib', 'Gurdwara Bangla Sahib', 'The gurdwara near Connaught Place'),
      e('city-gate', 'City gate', 'The gates of Old Delhi: Ajmeri, Turkman and Delhi Gate share this shape'),
      e('samrat-yantra', 'Samrat Yantra', 'The giant sundial of Jantar Mantar'), e('ram-yantra', 'Ram Yantra', 'One of Jantar Mantar\'s pair of pillared drums'), e('jai-prakash-yantra', 'Jai Prakash Yantra', 'One of Jantar Mantar\'s pair of bowls'), e('misra-yantra', 'Misra Yantra', 'The heart-shaped instrument of Jantar Mantar'),
      e('muhammad-shah-tomb', 'Tomb of Muhammad Shah Sayyid', 'Octagonal tomb in Lodhi Garden'), e('sikandar-lodi-tomb', 'Tomb of Sikandar Lodi', 'Octagonal tomb in Lodhi Garden'), e('isa-khan-tomb', 'Isa Khan\'s Tomb', 'Octagonal tomb beside Humayun\'s Tomb'),
      e('sabz-burj', 'Sabz Burj', 'The tiled tomb on the Nizamuddin roundabout'), e('shisha-gumbad', 'Shisha Gumbad', 'Square tomb in Lodhi Garden'), e('bara-gumbad', 'Bara Gumbad', 'Domed gateway with its mosque and guest house'),
      e('firoz-shah-tomb', 'Firoz Shah Tughlaq\'s Tomb', 'The tomb at Hauz Khas'), e('hauz-khas-madrasa', 'Hauz Khas Madrasa', 'The two wings of the college by the tank'),
      e('fatehpuri-masjid', 'Fatehpuri Masjid', 'The mosque at the west end of Chandni Chowk'), e('war-memorial', 'National War Memorial', 'Obelisk, flame and rings of name walls'),
      e('old-parliament', 'Old Parliament House', 'The round, colonnaded house of 1927'), e('new-parliament', 'New Parliament House', 'The three-cornered house of 2023'), e('connaught-place', 'Connaught Place colonnade', 'The white verandahs round the Inner Circle'),
    ],
  },
  {
    id: 'planes', title: 'Planes', text: 'The planes at the airport, on their wheels. They are based on ["Jet airplane" by weirdybeardyman](https://opengameart.org/content/jet-airplane) from OpenGameArt (CC0), reshaped and repainted by [build-planes.ts](../scripts/planes/build-planes.ts). The airlines are fictional. More paint schemes for the same texture layout are in [liveries.jpg](../models/planes/liveries.jpg).', sheet: 2, given: true,
    items: [e('narrow-body', 'Narrow-body airliner', 'Single-aisle jet with winglets'), e('wide-body', 'Wide-body airliner', 'Long-haul twin'), e('business-jet', 'Business jet', 'Small jet with its engines at the tail'), e('passenger-jet-original', 'Jet airplane', 'The original model the others start from')],
  },
];
