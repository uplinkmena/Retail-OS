#!/usr/bin/env python3
"""
The goods pictures of «شكل نشاطك» (web/src/ui/decor/art/<decor>.ts), one file per decor so a store loads only its own.

Each decor gets the goods its shop really sells, as full-colour pictures on a 32x32 canvas: from Microsoft's Fluent Emoji
(the «Color» set, MIT licence, fetched once from jsDelivr into a local cache) and, for the goods that set does not have
(the roastery's seeds and nuts and its paper cone «قرطاس», a dumbbell, a washing machine, an iron, a perfume bottle, a مبخرة,
a tyre, a tape measure, a sewing button), drawn here in the same soft, lit style.

Run from the repository root:  python3 web/scripts/decor-art.py   (needs the internet the first time, for the Fluent pictures)
The output is committed; do not edit it by hand.
"""
import json, os, re, sys, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'web', 'src', 'ui', 'decor', 'art')
CACHE = os.path.expanduser('~/.cache/uplinko-decor-art')
FLUENT = 'https://cdn.jsdelivr.net/gh/microsoft/fluentui-emoji@main/'
TREE = 'https://api.github.com/repos/microsoft/fluentui-emoji/git/trees/main?recursive=1'
RAW = 'https://raw.githubusercontent.com/microsoft/fluentui-emoji/main/'

# ------------------------------------------------------------------------------------------------ what each shop sells
# floor: the goods spread behind the work; hero: the picture on the login and the first screen (main, two companions, and small
# goods spilled in front). Names in lower case are drawn below; the others are Fluent Emoji names.
ART = {
  'roastery': {'floor': ['peanut-pair', 'seeds-black', 'seeds-white', 'almond', 'cashew', 'pistachio', 'hazelnut', 'coffee-beans'],
               'hero': ['paper-cone', 'peanut-pair', 'pistachio', ['seeds-black', 'almond', 'coffee-beans', 'seeds-white', 'cashew', 'hazelnut']]},
  'market': {'floor': ['Red apple', 'Carrot', 'Glass of milk', 'Egg', 'Cheese wedge', 'Lemon', 'Tomato', 'Banana', 'Bread'],
             'hero': ['Shopping cart', 'Basket', 'Glass of milk', ['Red apple', 'Lemon', 'Carrot', 'Egg', 'Tomato']]},
  'boutique': {'floor': ['Dress', 'Handbag', 'High-heeled shoe', 'T-shirt', 'Jeans', 'Womans hat', 'Scarf', 'Glasses', 'Necktie'],
               'hero': ['Dress', 'Handbag', 'Shopping bags', ['High-heeled shoe', 'Glasses', 'Scarf', 'Necktie']]},
  'gym': {'floor': ['dumbbell', 'Stopwatch', 'Trophy', 'Boxing glove', 'Running shoe', 'Soccer ball', 'Basketball', 'Tennis'],
          'hero': ['dumbbell', 'Stopwatch', 'Trophy', ['Boxing glove', 'Running shoe', 'Soccer ball', 'Tennis']]},
  'tech': {'floor': ['Mobile phone', 'Laptop', 'Headphone', 'Battery', 'Electric plug', 'Joystick', 'Watch', 'Camera', 'Keyboard'],
           'hero': ['Laptop', 'Mobile phone', 'Headphone', ['Watch', 'Battery', 'Electric plug', 'Joystick']]},
  'beauty': {'floor': ['Lipstick', 'Nail polish', 'Lotion bottle', 'Mirror', 'Hair pick', 'Soap', 'Rose', 'Ribbon'],
             'hero': ['Mirror', 'Lipstick', 'Nail polish', ['Rose', 'Lotion bottle', 'Hair pick', 'Sparkles']]},
  'barber': {'floor': ['Barber pole', 'Scissors', 'Razor', 'Hair pick', 'Mirror', 'Soap', 'Lotion bottle', 'Necktie'],
             'hero': ['Barber pole', 'Scissors', 'Razor', ['Hair pick', 'Lotion bottle', 'Soap', 'Sparkles']]},
  'diner': {'floor': ['Falafel', 'Hamburger', 'Pizza', 'French fries', 'Hot beverage', 'Steaming bowl', 'Stuffed flatbread', 'Cup with straw', 'Takeout box'],
            'hero': ['Hamburger', 'Pizza', 'Hot beverage', ['Falafel', 'French fries', 'Cup with straw', 'Stuffed flatbread']]},
  'sweets': {'floor': ['Birthday cake', 'Cupcake', 'Doughnut', 'Cookie', 'Chocolate bar', 'Candy', 'Custard', 'Honey pot', 'Lollipop'],
             'hero': ['Birthday cake', 'Cupcake', 'Doughnut', ['Cookie', 'Candy', 'Chocolate bar', 'Honey pot']]},
  'kids': {'floor': ['Teddy bear', 'Balloon', 'Baby bottle', 'Kite', 'Yo-yo', 'Puzzle piece', 'Crayon', 'Abacus'],
           'hero': ['Teddy bear', 'Balloon', 'Baby bottle', ['Puzzle piece', 'Crayon', 'Yo-yo', 'Abacus']]},
  'wedding': {'floor': ['Ring', 'Bouquet', 'Rose', 'Party popper', 'Confetti ball', 'Mirror ball', 'Gem stone', 'Wrapped gift', 'Sparkler'],
              'hero': ['Bouquet', 'Ring', 'Mirror ball', ['Party popper', 'Gem stone', 'Rose', 'Wrapped gift']]},
  'laundry': {'floor': ['washing-machine', 'iron', 'hanger', 'Soap', 'Bubbles', 'Sponge', 'T-shirt', 'Socks', 'Jeans'],
              'hero': ['washing-machine', 'iron', 'hanger', ['Bubbles', 'Soap', 'Socks', 'T-shirt']]},
  'bakery': {'floor': ['Flatbread', 'Bread', 'Baguette bread', 'Croissant', 'Bagel', 'Pretzel', 'Pie', 'Cookie', 'Waffle'],
             'hero': ['Bread', 'Baguette bread', 'Croissant', ['Flatbread', 'Bagel', 'Pretzel', 'Cookie']]},
  'oud': {'floor': ['perfume', 'mabkhara', 'Lotion bottle', 'Amphora', 'Candle', 'Rose', 'Gem stone', 'Herb'],
          'hero': ['perfume', 'mabkhara', 'Rose', ['Gem stone', 'Candle', 'Amphora', 'Sparkles']]},
  'garage': {'floor': ['tyre', 'Automobile', 'Wrench', 'Nut and bolt', 'Gear', 'Oil drum', 'Battery', 'Toolbox'],
             'hero': ['Automobile', 'tyre', 'Wrench', ['Nut and bolt', 'Gear', 'Oil drum', 'Battery']]},
  'library': {'floor': ['Books', 'Notebook', 'Pencil', 'Crayon', 'Straight ruler', 'Notebook with decorative cover', 'Paintbrush', 'Scissors', 'Abacus'],
              'hero': ['Books', 'Notebook with decorative cover', 'Pencil', ['Crayon', 'Straight ruler', 'Scissors', 'Paintbrush']]},
  'pets': {'floor': ['Dog face', 'Cat face', 'Bone', 'Paw prints', 'Fish', 'Stethoscope', 'Syringe', 'Pill'],
           'hero': ['Dog face', 'Cat face', 'Bone', ['Paw prints', 'Fish', 'Stethoscope', 'Pill']]},
  'blueprint': {'floor': ['Toolbox', 'Carpentry saw', 'Hammer', 'Ladder', 'Brick', 'Nut and bolt', 'Gear', 'Straight ruler', 'Safety vest'],
                'hero': ['Toolbox', 'Carpentry saw', 'Hammer', ['Nut and bolt', 'Brick', 'Straight ruler', 'Gear']]},
  'atelier': {'floor': ['Thread', 'Sewing needle', 'Yarn', 'Scissors', 'tape-measure', 'button', 'Necktie', 'Womans clothes', 'Ribbon'],
              'hero': ['Thread', 'Scissors', 'tape-measure', ['button', 'Sewing needle', 'Yarn', 'Ribbon']]},
  'press': {'floor': ['Printer', 'Newspaper', 'Artist palette', 'Paintbrush', 'Label', 'Framed picture', 'Camera', 'Receipt', 'Crayon'],
            'hero': ['Printer', 'Artist palette', 'Framed picture', ['Paintbrush', 'Label', 'Crayon', 'Receipt']]},
  'shop': {'floor': ['Shopping bags', 'Shopping cart', 'Package', 'Label', 'Receipt', 'Money bag', 'Credit card', 'Coin', 'Wrapped gift'],
           'hero': ['Shopping bags', 'Package', 'Label', ['Coin', 'Receipt', 'Credit card', 'Wrapped gift']]},
  'mall': {'floor': ['Shopping bags', 'Credit card', 'Gem stone', 'Dress', 'Mobile phone', 'Wrapped gift', 'Watch', 'Running shoe', 'perfume'],
           'hero': ['Shopping bags', 'Credit card', 'Gem stone', ['Watch', 'perfume', 'Wrapped gift', 'Running shoe']]},
  'butcher': {'floor': ['Cut of meat', 'Meat on bone', 'Poultry leg', 'Fish', 'Shrimp', 'Crab', 'Egg', 'Lemon', 'Herb'],
              'hero': ['Cut of meat', 'Poultry leg', 'Fish', ['Shrimp', 'Lemon', 'Herb', 'Egg']]},
  'materials': {'floor': ['cement-bag', 'Brick', 'pipe', 'Bucket', 'Hammer', 'Screwdriver', 'Electric plug', 'Light bulb', 'Nut and bolt', 'Shower'],
                'hero': ['cement-bag', 'Brick', 'pipe', ['Light bulb', 'Electric plug', 'Screwdriver', 'Nut and bolt']]},
  'timber': {'floor': ['plank', 'Wood', 'Axe', 'Carpentry saw', 'Evergreen tree', 'Deciduous tree', 'Straight ruler', 'Hammer', 'Nut and bolt'],
             'hero': ['plank', 'Wood', 'Carpentry saw', ['Axe', 'Straight ruler', 'Evergreen tree', 'Hammer']]},
  'optics': {'floor': ['Glasses', 'Sunglasses', 'eye-chart', 'Eye', 'lens-case', 'Magnifying glass tilted left', 'Goggles', 'Sparkles'],
             'hero': ['Glasses', 'Sunglasses', 'eye-chart', ['lens-case', 'Eye', 'Magnifying glass tilted left', 'Sparkles']]},
  'florist': {'floor': ['Bouquet', 'Rose', 'Tulip', 'Sunflower', 'Hibiscus', 'Cherry blossom', 'Wrapped gift', 'Ribbon', 'Balloon', 'Potted plant'],
              'hero': ['Bouquet', 'Wrapped gift', 'Tulip', ['Rose', 'Ribbon', 'Love letter', 'Sunflower']]},
  'tutor': {'floor': ['Books', 'Graduation cap', 'Pencil', 'Straight ruler', 'Triangular ruler', 'Abacus', 'Memo', 'Notebook', 'Alarm clock', 'Test tube'],
            'hero': ['Graduation cap', 'Books', 'Abacus', ['Pencil', 'Triangular ruler', 'Memo', 'Alarm clock']]},
  'arcade': {'floor': ['Video game', 'Joystick', 'Game die', 'Trophy', 'Headphone', 'Television', 'Cup with straw', 'Popcorn', 'Alien monster'],
             'hero': ['Video game', 'Headphone', 'Trophy', ['Joystick', 'Popcorn', 'Cup with straw', 'Game die']]},
  'pharmacy': {'floor': ['Pill', 'Syringe', 'Stethoscope', 'Adhesive bandage', 'Thermometer', 'Lotion bottle', 'Test tube', 'Baby bottle', 'Soap', 'Dna'],
               'hero': ['Pill', 'Stethoscope', 'Lotion bottle', ['Syringe', 'Adhesive bandage', 'Thermometer', 'Baby bottle']]},
  'charge': {'floor': ['Mobile phone', 'Mobile phone with arrow', 'Battery', 'Electric plug', 'Credit card', 'Coin', 'Dollar banknote', 'Money with wings', 'Antenna bars', 'Headphone'],
             'hero': ['Mobile phone with arrow', 'Money bag', 'Credit card', ['Coin', 'Battery', 'Antenna bars', 'Dollar banknote']]},
  'stays': {'floor': ['Bed', 'Key', 'Bellhop bell', 'Luggage', 'Couch and lamp', 'Bathtub', 'Door', 'Old key', 'Hot beverage'],
            'hero': ['Bed', 'Bellhop bell', 'Luggage', ['Key', 'Couch and lamp', 'Old key', 'Door']]},
}

# ------------------------------------------------------------------------------------------------ the goods drawn here
def g(id_, stops, x1=0, y1=0, x2=1, y2=1):
    s = ''.join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops)
    return f'<linearGradient id="{id_}" x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}">{s}</linearGradient>'

def rg(id_, stops, cx=0.35, cy=0.3, r=0.75):
    s = ''.join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops)
    return f'<radialGradient id="{id_}" cx="{cx}" cy="{cy}" r="{r}">{s}</radialGradient>'

SHADOW = '<ellipse cx="16" cy="29.2" rx="{rx}" ry="1.5" fill="#000" opacity=".13"/>'

SEED = 'M0,-7.5C3.8,-7.5 4.4,-2.5 3.4,1.8C2.6,5 1.2,7.5 0,7.8C-1.2,7.5 -2.6,5 -3.4,1.8C-4.4,-2.5 -3.8,-7.5 0,-7.5Z'
def seed_black(x, y, a, s=1.0):
    return (f'<g transform="translate({x} {y}) rotate({a}) scale({s})"><path d="{SEED}" fill="url(#sb)"/>'
            '<path d="M-1.7,-6.4C-2.5,-2 -2.1,2.8 -0.9,6.2M0.3,-7.1C0.5,-2 0.5,3 0.15,7.1M2.1,-6.3C2.7,-2 2.2,2.6 1.15,6.1" '
            'stroke="#ECE7DC" stroke-width=".62" stroke-linecap="round" fill="none" opacity=".88"/>'
            '<ellipse cx="-1.4" cy="-3.2" rx="1" ry="2.6" fill="#fff" opacity=".16"/></g>')

WSEED = 'M0,-8C4.2,-8 5.2,-2.5 4.6,1.8C4,5.4 2,7.6 0,8C-2,7.6 -4,5.4 -4.6,1.8C-5.2,-2.5 -4.2,-8 0,-8Z'
def seed_white(x, y, a, s=1.0):
    return (f'<g transform="translate({x} {y}) rotate({a}) scale({s})"><path d="{WSEED}" fill="url(#sw)"/>'
            f'<path d="{WSEED}" transform="scale(.76)" fill="none" stroke="#D3BC90" stroke-width=".7" opacity=".85"/>'
            '<path d="M0,6.2L0,8" stroke="#A88B5B" stroke-width=".6" stroke-linecap="round"/>'
            '<ellipse cx="-1.6" cy="-3.4" rx="1.2" ry="2.6" fill="#fff" opacity=".55"/></g>')

ALMOND = 'M0,-9C3.4,-6.8 5.6,-1.6 5.2,2.8C4.8,6.6 2.4,8.6 0,8.6C-2.4,8.6 -4.8,6.6 -5.2,2.8C-5.6,-1.6 -3.4,-6.8 0,-9Z'
def almond(x, y, a, s=1.0):
    return (f'<g transform="translate({x} {y}) rotate({a}) scale({s})"><path d="{ALMOND}" fill="url(#al)"/>'
            '<path d="M-2.4,-4.6C-1.6,-1 -1.7,2.6 -2.5,6.4M0.6,-6.6C1.1,-2 1,2.4 0.3,7.6M2.9,-3.6C3.4,-0.6 3.2,2.6 2.2,5.8" stroke="#6E3B17" '
            'stroke-width=".5" stroke-linecap="round" fill="none" opacity=".38"/>'
            '<ellipse cx="-2" cy="-2.6" rx="1.1" ry="3" fill="#fff" opacity=".2"/></g>')

CASHEW = ('M-6,-6C-2,-9.6 4.6,-8.4 6.4,-3.2C7.6,.4 6,5.2 2.2,7.4C-.6,9 -4.8,8.6 -5.6,6.2C-6.2,4.4 -4.4,3.6 -2.6,3.4'
          'C0,3.1 1.6,.8 1,-1.6C.4,-3.8 -2.6,-4 -4.4,-3.4C-6.4,-2.8 -7.6,-4.6 -6,-6Z')
def cashew(x, y, a, s=1.0):
    return (f'<g transform="translate({x} {y}) rotate({a}) scale({s})"><path d="{CASHEW}" fill="url(#ca)"/>'
            '<path d="M-4.6,-6.4C-.8,-8.4 3.8,-7 5.2,-3.2" stroke="#fff" stroke-width="1.1" stroke-linecap="round" fill="none" opacity=".45"/>'
            '<path d="M4.6,1.4C4,3.8 2.4,5.8 .2,6.8" stroke="#B9874A" stroke-width=".6" stroke-linecap="round" fill="none" opacity=".55"/></g>')

def pistachio(x, y, a, s=1.0):
    return (f'<g transform="translate({x} {y}) rotate({a}) scale({s})">'
            '<ellipse cx="0" cy="1" rx="3.5" ry="6.6" fill="url(#pk)"/>'
            '<path d="M-3.3,-1.2C-2.4,-4.4 -1,-5.6 .2,-5.6C-1,-3.2 -1.4,.4 -1,4.2C-2.6,3.4 -3.6,1.6 -3.3,-1.2Z" fill="#8C4C5C" opacity=".85"/>'
            '<path d="M-.8,-7.4C-5,-7 -6.8,-2.4 -6.4,2.2C-6,6.4 -3.4,8.8 0,8.8L0,6.4C-2.2,6.4 -3.9,4.4 -4.1,1.7C-4.3,-1.6 -3,-5 -.8,-5.8Z" fill="url(#ps)"/>'
            '<path d="M.8,-7.4C5,-7 6.8,-2.4 6.4,2.2C6,6.4 3.4,8.8 0,8.8L0,6.4C2.2,6.4 3.9,4.4 4.1,1.7C4.3,-1.6 3,-5 .8,-5.8Z" fill="url(#ps2)"/>'
            '<path d="M-4.8,-2.6C-5.2,0 -4.6,3 -3,5" stroke="#fff" stroke-width=".9" stroke-linecap="round" fill="none" opacity=".45"/></g>')

HAZEL = 'M0,-6.6C5.2,-6.6 8,-2.6 7.6,1.8C7.2,6.6 3.8,9 0,9C-3.8,9 -7.2,6.6 -7.6,1.8C-8,-2.6 -5.2,-6.6 0,-6.6Z'
def hazelnut(x, y, a, s=1.0):
    return (f'<g transform="translate({x} {y}) rotate({a}) scale({s})"><path d="{HAZEL}" fill="url(#hz)"/>'
            '<path d="M-5.6,-4.2C-2.6,-7 2.6,-7 5.6,-4.2C3,-2.5 -3,-2.5 -5.6,-4.2Z" fill="url(#hc)"/>'
            '<path d="M-3.2,-1.6C-3.6,2.2 -3,5.6 -1.7,7.8M1.4,-2C1.6,2 1.4,5.4 .6,8.4M4.4,-1.2C4.6,2 4,4.8 2.8,6.8" stroke="#4E2609" '
            'stroke-width=".5" stroke-linecap="round" fill="none" opacity=".3"/>'
            '<path d="M0,-6.6L.5,-8.6" stroke="#6E4220" stroke-width=".9" stroke-linecap="round"/>'
            '<ellipse cx="-3.2" cy="1" rx="1.4" ry="3" fill="#fff" opacity=".16"/></g>')

def bean(x, y, a, s=1.0):
    return (f'<g transform="translate({x} {y}) rotate({a}) scale({s})"><ellipse rx="5.2" ry="7" fill="url(#cb)"/>'
            '<path d="M.7,-6.5C-1.9,-3 2.3,2 -.6,6.5" stroke="#1A0D05" stroke-width="1.15" stroke-linecap="round" fill="none"/>'
            '<path d="M1.8,-5.6C-.5,-2.4 3.1,1.8 .8,5.6" stroke="#A9764E" stroke-width=".45" stroke-linecap="round" fill="none" opacity=".6"/>'
            '<ellipse cx="-2.3" cy="-2.4" rx="1.1" ry="2.6" fill="#fff" opacity=".18"/></g>')

PEANUT = ('M0,-10C3.3,-10 4.6,-7.6 4.2,-5C3.9,-3.2 3,-2.2 3.2,-.6C3.4,1 4.8,2.2 4.8,4.6C4.8,8 2.6,10.2 0,10.2C-2.6,10.2 -4.8,8 -4.8,4.6'
          'C-4.8,2.2 -3.4,1 -3.2,-.6C-3,-2.2 -3.9,-3.2 -4.2,-5C-4.6,-7.6 -3.3,-10 0,-10Z')
def peanut(x, y, a, s=1.0):
    net = ''.join(f'<path d="M-3.6,{v}L3.6,{v + 1.2}" stroke="#A8783F" stroke-width=".45" opacity=".55"/>' for v in (-7, -4.5, 2.2, 5, 7.6))
    return (f'<g transform="translate({x} {y}) rotate({a}) scale({s})"><path d="{PEANUT}" fill="url(#pn)"/>{net}'
            '<path d="M-1.4,-9.2C-1.8,-4 -1.6,4 -1.2,9.4M1.6,-9.2C1.9,-4 1.8,4 1.4,9.4" stroke="#B7864A" stroke-width=".5" fill="none" opacity=".5"/>'
            '<ellipse cx="-2.2" cy="-5.6" rx="1" ry="2.4" fill="#fff" opacity=".3"/><ellipse cx="-2.4" cy="4" rx="1.1" ry="2.6" fill="#fff" opacity=".26"/></g>')

NUT_DEFS = (g('sb', [(0, '#575757'), (1, '#121212')]) + g('sw', [(0, '#FFFBF0'), (1, '#E4D2AC')])
            + g('al', [(0, '#DCA568'), (1, '#8A4F22')]) + g('ca', [(0, '#FCE4B8'), (1, '#C8924E')])
            + g('pk', [(0, '#B6DD63'), (1, '#4F8A1C')]) + g('ps', [(0, '#F3E2BE'), (1, '#C4A06A')]) + g('ps2', [(0, '#E9D3A6'), (1, '#B88F57')])
            + rg('hz', [(0, '#CD8848'), (1, '#653311')]) + g('hc', [(0, '#EDD6AC'), (1, '#C29C66')])
            + g('cb', [(0, '#86522F'), (1, '#2A170A')]) + g('pn', [(0, '#EEC587'), (1, '#AE7C3D')]))

def nut(body, rx=9):
    return f'<defs>{NUT_DEFS}</defs>{SHADOW.format(rx=rx)}{body}'

DRAWN = {
  'seeds-black': nut(seed_black(10.5, 14, -28) + seed_black(21.5, 12.5, 22) + seed_black(16, 21.5, 84, .95)),
  'seeds-white': nut(seed_white(10.5, 14.5, -24) + seed_white(21.5, 13, 20) + seed_white(16, 22, 86, .95)),
  'almond': nut(almond(11.5, 16, -28) + almond(21, 15, 24)),
  'cashew': nut(cashew(11, 13.5, -12) + cashew(21.5, 19.5, 160)),
  'pistachio': nut(pistachio(15, 16.5, -14, 1.25) + pistachio(25, 8.5, 32, .62)),
  'hazelnut': nut(hazelnut(13.5, 16, -8, 1.05) + hazelnut(24.5, 10.5, 18, .62)),
  'coffee-beans': nut(bean(11.5, 14.5, -32) + bean(20.5, 18.5, 26)),
  'peanut-pair': nut(peanut(12, 16, -30, .95) + peanut(22.5, 15, 28, .82)),
  # the roastery's own picture: a kraft paper cone of seeds, a few spilling
  'paper-cone': ('<defs>' + NUT_DEFS + g('kr', [(0, '#E6C795'), (.6, '#C99B5E'), (1, '#A87A43')], 0, 0, 1, 0)
                 + g('kin', [(0, '#5A3B1E'), (1, '#8A5E33')]) + '</defs>' + SHADOW.format(rx=7)
                 + '<path d="M4.4,8.6L27.4,10.2L13.8,30Z" fill="url(#kr)"/>'
                 + '<path d="M16.6,9.4L14.2,29.2" stroke="#9A6E3B" stroke-width=".55" opacity=".6"/>'
                 + '<path d="M4.4,8.6L13.8,30" stroke="#F4DEB6" stroke-width=".8" opacity=".7"/>'
                 + '<path d="M9,10.8L19.4,13.2M8.2,14.6L17.4,16.6" stroke="#A47A45" stroke-width=".45" opacity=".35"/>'
                 + '<path d="M4.4,8.6C10,6 22.4,6.8 27.4,10.2C21.6,12.4 10.2,11.6 4.4,8.6Z" fill="url(#kin)"/>'
                 + '<path d="M5.4,8.7C7.4,3.4 13.6,1.6 17.4,2.4C21.8,3.2 25.6,6.2 26.6,9.6C20.6,11 11,10.6 5.4,8.7Z" fill="#33251A"/>'
                 + seed_black(9.5, 6.6, -60, .42) + seed_black(13.4, 4.6, -20, .42) + seed_white(17.6, 4.4, 30, .4) + seed_black(21.4, 6.2, 64, .42)
                 + seed_white(11.2, 8.4, 80, .4) + seed_black(16, 7.2, 10, .42) + seed_black(19.6, 8.6, -80, .4) + seed_white(24.2, 8.8, -30, .38)
                 + seed_black(26.6, 25.6, 40, .5) + seed_white(29, 21.4, -20, .46) + '<path d="M8.2,12.6L11,22" stroke="#fff" stroke-width="1" stroke-linecap="round" opacity=".28"/>'),
  'dumbbell': ('<defs>' + g('dbar', [(0, '#E5E7EB'), (1, '#6B7280')], 0, 0, 0, 1) + g('dpl', [(0, '#4B5563'), (1, '#0F172A')])
               + g('dpl2', [(0, '#6B7280'), (1, '#1F2937')]) + '</defs>' + SHADOW.format(rx=12)
               + '<rect x="8" y="14.8" width="16" height="2.4" rx="1.2" fill="url(#dbar)"/>'
               + '<rect x="2.6" y="14.4" width="1.8" height="3.2" rx=".7" fill="url(#dbar)"/><rect x="27.6" y="14.4" width="1.8" height="3.2" rx=".7" fill="url(#dbar)"/>'
               + '<rect x="4" y="8.6" width="3.4" height="14.8" rx="1.3" fill="url(#dpl)"/><rect x="7.1" y="10.4" width="2.6" height="11.2" rx="1" fill="url(#dpl2)"/>'
               + '<rect x="24.6" y="8.6" width="3.4" height="14.8" rx="1.3" fill="url(#dpl)"/><rect x="22.3" y="10.4" width="2.6" height="11.2" rx="1" fill="url(#dpl2)"/>'
               + '<rect x="4.7" y="9.6" width=".9" height="12.6" rx=".45" fill="#fff" opacity=".22"/><rect x="25.3" y="9.6" width=".9" height="12.6" rx=".45" fill="#fff" opacity=".22"/>'),
  'washing-machine': ('<defs>' + g('wmb', [(0, '#FFFFFF'), (1, '#D9E1EA')]) + g('wmg', [(0, '#CFE5FF'), (1, '#2F7BEA')])
                      + g('wmr', [(0, '#B5C2D1'), (1, '#6B7B8F')]) + '</defs>' + SHADOW.format(rx=11)
                      + '<rect x="5.5" y="3.6" width="21" height="25" rx="3.2" fill="url(#wmb)"/>'
                      + '<path d="M5.5,9.2V6.8a3.2,3.2 0 0 1 3.2,-3.2h14.6a3.2,3.2 0 0 1 3.2,3.2V9.2Z" fill="#C9D3DF"/>'
                      + '<rect x="8.4" y="5.4" width="6.4" height="2" rx=".8" fill="#38BDF8"/><circle cx="22.3" cy="6.4" r="1.4" fill="#64748B"/><circle cx="18.8" cy="6.4" r=".8" fill="#94A3B8"/>'
                      + '<circle cx="16" cy="18.4" r="7.4" fill="url(#wmr)"/><circle cx="16" cy="18.4" r="5.7" fill="url(#wmg)"/>'
                      + '<path d="M10.6,19.6C12.4,18.2 14,20.8 16,19.4C18,18 19.6,20.6 21.4,19.4L21.2,21.4C20,23.2 18.2,24.1 16,24.1C13.6,24.1 11.6,22.9 10.6,21Z" fill="#1D5BC2" opacity=".55"/>'
                      + '<circle cx="13.6" cy="16.4" r="1" fill="#fff" opacity=".8"/><circle cx="17.4" cy="15.2" r=".7" fill="#fff" opacity=".75"/><circle cx="18.8" cy="17.6" r="1.2" fill="#fff" opacity=".6"/>'
                      + '<path d="M11.8,14.6A5.7,5.7 0 0 1 16,12.7" stroke="#fff" stroke-width="1.1" stroke-linecap="round" fill="none" opacity=".7"/>'),
  'iron': ('<defs>' + g('isole', [(0, '#F3F4F6'), (1, '#8B95A3')], 0, 0, 0, 1) + g('ibody', [(0, '#7DD3FC'), (1, '#0E7490')]) + '</defs>' + SHADOW.format(rx=12)
           + '<path d="M3.6,24.2C5.6,18.6 10.4,16.4 15.6,16.4H28.4V24.2Z" fill="url(#isole)"/>'
           + '<path d="M6.2,22.4C8,18.4 11.8,16.4 16,16.4H27.4V12.4C27.4,10.6 26,9.2 24.2,9.2H19.6C13.4,9.2 8.2,14.2 6.2,22.4Z" fill="url(#ibody)"/>'
           + '<path d="M15.2,9.4C15.2,6 17,4.6 20,4.6H24.6C26.2,4.6 27.4,5.8 27.4,7.4V9.6" stroke="#1F2937" stroke-width="2.3" fill="none" stroke-linejoin="round"/>'
           + '<circle cx="21.6" cy="13.4" r="1.6" fill="#F8FAFC"/><circle cx="21.6" cy="13.4" r=".7" fill="#EF4444"/>'
           + '<path d="M10.4,17.4C11.6,14.6 13.8,12.4 16.6,11.6" stroke="#fff" stroke-width="1" stroke-linecap="round" fill="none" opacity=".5"/>'
           + '<circle cx="4.8" cy="14.6" r="1.6" fill="#E5E7EB" opacity=".9"/><circle cx="6.8" cy="11.8" r="1.2" fill="#E5E7EB" opacity=".75"/><circle cx="4.2" cy="9.8" r=".9" fill="#E5E7EB" opacity=".6"/>'),
  'hanger': ('<defs>' + g('hw', [(0, '#DCA46B'), (1, '#86542C')]) + '</defs>' + SHADOW.format(rx=12)
             + '<path d="M16,4.4C14.2,4.4 13.4,6.6 14.8,7.8C15.6,8.4 16,9 16,10.4" stroke="#9CA3AF" stroke-width="1.5" stroke-linecap="round" fill="none"/>'
             + '<path fill-rule="evenodd" d="M3.4,22C3.4,20.6 4.1,19.8 5.3,19.2L15,11.2C15.6,10.7 16.4,10.7 17,11.2L26.7,19.2C27.9,19.8 28.6,20.6 28.6,22C28.6,23.2 27.7,24.1 26.5,24.1H5.5C4.3,24.1 3.4,23.2 3.4,22ZM8.7,21.7L16,15.3L23.3,21.7Z" fill="url(#hw)"/>'
             + '<path d="M5.6,20.4L15.4,12.4" stroke="#fff" stroke-width=".9" stroke-linecap="round" opacity=".4"/>'),
  'perfume': ('<defs>' + g('pfg', [(0, '#FFE19A'), (.55, '#F0A23A'), (1, '#B5600E')]) + g('pfc', [(0, '#FCE59A'), (1, '#B4822A')]) + '</defs>' + SHADOW.format(rx=7)
              + '<path d="M9.6,14.2L16,9.4L22.4,14.2V25.2C22.4,27.4 20.6,29.2 18.4,29.2H13.6C11.4,29.2 9.6,27.4 9.6,25.2Z" fill="url(#pfg)"/>'
              + '<path d="M16,9.4V29.2M9.6,14.2H22.4M9.6,20.6L22.4,20.6" stroke="#fff" stroke-width=".6" opacity=".28"/>'
              + '<rect x="14.5" y="6.5" width="3" height="3.4" rx=".6" fill="#E3A947"/>'
              + '<path d="M16,1.4C18.8,3.1 19.4,5.3 17.9,6.8H14.1C12.6,5.3 13.2,3.1 16,1.4Z" fill="url(#pfc)"/>'
              + '<path d="M11.4,15.4V25" stroke="#fff" stroke-width="1.3" stroke-linecap="round" opacity=".5"/>'
              + '<path d="M25.6,6.2l.7,1.8l1.8,.7l-1.8,.7l-.7,1.8l-.7,-1.8l-1.8,-.7l1.8,-.7z" fill="#F7D774"/>'),
  'mabkhara': ('<defs>' + g('mbg', [(0, '#F6D77A'), (1, '#9C6A1A')]) + g('mbe', [(0, '#FB923C'), (1, '#B91C1C')]) + '</defs>' + SHADOW.format(rx=8)
               + '<path d="M14,13.4C12,10.8 16,9.2 14.4,6.2C13.5,4.6 14.9,3 16,2.4" stroke="#CBD5E1" stroke-width="1.3" stroke-linecap="round" fill="none" opacity=".8"/>'
               + '<path d="M18.2,13.4C20.2,11 17.2,8.8 19,6.6" stroke="#CBD5E1" stroke-width="1.1" stroke-linecap="round" fill="none" opacity=".55"/>'
               + '<path d="M9.6,28.4H22.4L20.4,24.6H11.6Z" fill="url(#mbg)"/><path d="M14.4,24.6H17.6L17.1,21.6H14.9Z" fill="url(#mbg)"/>'
               + '<path d="M8.2,15.6H23.8C23.8,19.8 20.4,22.2 16,22.2C11.6,22.2 8.2,19.8 8.2,15.6Z" fill="url(#mbg)"/>'
               + '<path d="M9.8,15.6C11.4,13.6 20.6,13.6 22.2,15.6Z" fill="url(#mbe)"/>'
               + '<circle cx="12" cy="18.4" r=".7" fill="#7A4E12"/><circle cx="16" cy="19.4" r=".7" fill="#7A4E12"/><circle cx="20" cy="18.4" r=".7" fill="#7A4E12"/>'
               + '<path d="M10,17C11,19.4 13,20.6 16,20.8" stroke="#fff" stroke-width=".8" stroke-linecap="round" fill="none" opacity=".45"/>'),
  'tyre': ('<defs>' + rg('tyr', [(0, '#3A3A3A'), (1, '#0E0E0E')], .4, .35, .8) + g('trim', [(0, '#F3F4F6'), (1, '#8B95A3')]) + '</defs>' + SHADOW.format(rx=11)
           + '<circle cx="16" cy="15.6" r="13" fill="url(#tyr)"/>'
           + '<circle cx="16" cy="15.6" r="11.6" fill="none" stroke="#45454D" stroke-width="2.2" stroke-dasharray="2.4 1.7"/>'
           + '<circle cx="16" cy="15.6" r="8.6" fill="#1B1B1B"/><circle cx="16" cy="15.6" r="6.8" fill="url(#trim)"/>'
           + '<circle cx="16" cy="15.6" r="2.2" fill="#6B7280"/>'
           + ''.join(f'<circle cx="{16 + 4.2 * c:.2f}" cy="{15.6 + 4.2 * s:.2f}" r=".75" fill="#4B5563"/>' for c, s in ((1, 0), (.309, .951), (-.809, .588), (-.809, -.588), (.309, -.951)))
           + '<path d="M11.4,12.2A6.8,6.8 0 0 1 16,8.8" stroke="#fff" stroke-width="1" stroke-linecap="round" fill="none" opacity=".7"/>'),
  'tape-measure': ('<defs>' + g('tmc', [(0, '#FDE68A'), (1, '#CA8A04')]) + '</defs>' + SHADOW.format(rx=11)
                   + '<path d="M19,19.6H29V24.2H19Z" fill="#FEF3C7"/>'
                   + ''.join(f'<path d="M{x},19.6V{21.4 if i % 2 else 22.4}" stroke="#1F2937" stroke-width=".45"/>' for i, x in enumerate((20.4, 21.8, 23.2, 24.6, 26, 27.4)))
                   + '<rect x="28.4" y="19.2" width="1.6" height="5.4" rx=".4" fill="#374151"/>'
                   + '<rect x="4.4" y="7" width="17.4" height="17.4" rx="5.2" fill="url(#tmc)"/>'
                   + '<circle cx="13.1" cy="15.7" r="4.8" fill="#1F2937"/><circle cx="13.1" cy="15.7" r="2.1" fill="#FACC15"/>'
                   + '<path d="M6.6,10.4C7.6,8.8 9.2,8 11,8" stroke="#fff" stroke-width="1" stroke-linecap="round" fill="none" opacity=".55"/>'),
  # 2026-11-08: the goods the new trades sell that Fluent does not have
  'cement-bag': ('<defs>' + g('cbg', [(0, '#ECE5D6'), (1, '#A89D86')]) + g('cbl', [(0, '#F2BE2E'), (1, '#C2700A')]) + '</defs>' + SHADOW.format(rx=10)
                 + '<path d="M8.4,4.6L10.4,2.6H21.6L23.6,4.6Z" fill="#C9BFA9"/>'
                 + '<path d="M7,6.2C7,5.2 7.8,4.6 8.8,4.6H23.2C24.2,4.6 25,5.2 25,6.2L26.2,26.6C26.3,27.8 25.4,28.6 24.2,28.6H7.8C6.6,28.6 5.7,27.8 5.8,26.6Z" fill="url(#cbg)"/>'
                 + '<path d="M7.4,8H24.6" stroke="#8C8270" stroke-width=".7" stroke-dasharray="1.2 1"/>'
                 + '<path d="M6.5,13.2H25.5L25.9,21.6H6.1Z" fill="url(#cbl)"/>'
                 + '<path d="M10,16.2H22M11.6,18.8H20.4" stroke="#FFF7E0" stroke-width="1.2" stroke-linecap="round" opacity=".9"/>'
                 + '<path d="M8.6,9.8L8,26" stroke="#fff" stroke-width="1.2" stroke-linecap="round" opacity=".35"/>'
                 + '<path d="M7.6,25.6H24.4" stroke="#8C8270" stroke-width=".7" stroke-dasharray="1.2 1"/>'),
  'pipe': ('<defs>' + g('ppg', [(0, '#F8FAFC'), (.55, '#CBD5E1'), (1, '#8B98AB')], 0, 0, 0, 1) + g('ppv', [(0, '#F8FAFC'), (.55, '#CBD5E1'), (1, '#8B98AB')]) + g('ppf', [(0, '#7DB6FA'), (1, '#1D4ED8')]) + '</defs>' + SHADOW.format(rx=12)
           + '<rect x="2.6" y="18.2" width="18.6" height="6.6" rx="1.2" fill="url(#ppg)"/>'
           + '<rect x="21.2" y="3.2" width="6.6" height="13" rx="1.2" fill="url(#ppv)"/>'
           + '<rect x="19.6" y="15.2" width="9.8" height="11" rx="2.4" fill="url(#ppf)"/>'
           + '<rect x="19.6" y="2.4" width="9.8" height="2.6" rx="1" fill="url(#ppf)"/>'
           + '<path d="M4.4,19.8H19.4" stroke="#fff" stroke-width="1.1" stroke-linecap="round" opacity=".8"/>'
           + '<path d="M22.8,6V14.6" stroke="#fff" stroke-width="1.1" stroke-linecap="round" opacity=".8"/>'
           + '<path d="M21.2,17.2C22.4,16.6 25,16.6 26.4,17.2" stroke="#fff" stroke-width=".9" stroke-linecap="round" fill="none" opacity=".55"/>'),
  'plank': ('<defs>' + g('pkw', [(0, '#E9BE82'), (1, '#A86B32')], 0, 0, 0, 1) + rg('pke', [(0, '#F6DDB0'), (1, '#C48A4E')], .5, .5, .7) + '</defs>' + SHADOW.format(rx=13)
            + ''.join(f'<rect x="{2.6 + o}" y="{y}" width="21.4" height="5.6" rx=".7" fill="url(#pkw)"/>'
                      f'<path d="M{4.6 + o},{y + 1.8}C{9 + o},{y + 1.2} {14 + o},{y + 2.6} {21 + o},{y + 1.8}M{5.4 + o},{y + 3.8}C{11 + o},{y + 3.2} {16 + o},{y + 4.4} {22.4 + o},{y + 3.6}" stroke="#8A5527" stroke-width=".45" fill="none" opacity=".55"/>'
                      f'<rect x="{24 + o}" y="{y}" width="5.4" height="5.6" rx=".9" fill="url(#pke)"/>'
                      f'<ellipse cx="{26.7 + o}" cy="{y + 2.8}" rx="1.6" ry="1.5" fill="none" stroke="#9A6534" stroke-width=".45"/><ellipse cx="{26.7 + o}" cy="{y + 2.8}" rx=".6" ry=".55" fill="#9A6534"/>'
                      for o, y in ((0, 21.6), (-1.2, 15.6), (0.6, 9.6)))
            + '<path d="M4,10.6H20" stroke="#fff" stroke-width=".9" stroke-linecap="round" opacity=".45"/>'),
  'eye-chart': ('<defs>' + g('ecg', [(0, '#FFFFFF'), (1, '#E2E8F0')]) + '</defs>' + SHADOW.format(rx=9)
                + '<rect x="6.6" y="2.4" width="18.8" height="26.4" rx="1.8" fill="url(#ecg)" stroke="#CBD5E1" stroke-width=".6"/>'
                + ''.join(f'<g transform="translate({x} {y}) scale({k}) rotate({r} 3.5 3.5)" fill="#111827"><rect width="1.8" height="7"/><rect width="7" height="1.6"/><rect y="2.7" width="6" height="1.6"/><rect y="5.4" width="7" height="1.6"/></g>'
                          for x, y, k, r in ((12.5, 4.6, 1, 0), (10.4, 13.2, .5, 90), (17.4, 13.2, .5, 180), (9.6, 20.2, .32, 270), (14.8, 20.2, .32, 0), (20, 20.2, .32, 90)))
                + '<path d="M8.6,18.2H23.4" stroke="#DC2626" stroke-width=".7"/>'
                + '<path d="M10,25.4H22" stroke="#94A3B8" stroke-width="1" stroke-dasharray="1 1.1" stroke-linecap="round"/>'),
  'lens-case': ('<defs>' + rg('lcb', [(0, '#DBEAFE'), (1, '#2563EB')]) + rg('lcw', [(0, '#FFFFFF'), (1, '#C3CCD8')]) + '</defs>' + SHADOW.format(rx=12)
                + '<rect x="9.4" y="13.2" width="13.2" height="5.6" rx="1.8" fill="#94A3B8"/>'
                + '<circle cx="9" cy="16" r="6.8" fill="url(#lcw)"/><circle cx="23" cy="16" r="6.8" fill="url(#lcb)"/>'
                + '<circle cx="9" cy="16" r="4.4" fill="none" stroke="#94A3B8" stroke-width=".7"/><circle cx="23" cy="16" r="4.4" fill="none" stroke="#1E40AF" stroke-width=".7"/>'
                + '<path d="M5.2,13.4C6,11.6 7.6,10.6 9.4,10.6M19.2,13.4C20,11.6 21.6,10.6 23.4,10.6" stroke="#fff" stroke-width="1" stroke-linecap="round" fill="none" opacity=".75"/>'),
  'button': ('<defs>' + rg('btn', [(0, '#FBCFE8'), (.55, '#EC4899'), (1, '#9D174D')], .35, .3, .85) + '</defs>' + SHADOW.format(rx=8)
             + '<circle cx="16" cy="15.6" r="9.4" fill="url(#btn)"/><circle cx="16" cy="15.6" r="7.2" fill="none" stroke="#831843" stroke-width=".7" opacity=".45"/>'
             + ''.join(f'<circle cx="{x}" cy="{y}" r="1.25" fill="#6B0F38"/>' for x, y in ((13.8, 13.4), (18.2, 13.4), (13.8, 17.8), (18.2, 17.8)))
             + '<path d="M13.8,13.4L18.2,17.8M18.2,13.4L13.8,17.8" stroke="#FDF2F8" stroke-width=".7" stroke-linecap="round"/>'
             + '<path d="M10.2,12.6C11,10.2 13,8.6 15.4,8.4" stroke="#fff" stroke-width="1" stroke-linecap="round" fill="none" opacity=".6"/>'),
}

# ------------------------------------------------------------------------------------------------ fetching and tidying
def fetch(url, dest):
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return open(dest, encoding='utf-8').read()
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    req = urllib.request.Request(url, headers={'User-Agent': 'uplinko-decor-art'})
    data = urllib.request.urlopen(req, timeout=60).read().decode('utf-8')
    open(dest, 'w', encoding='utf-8').write(data)
    return data

def fluent_paths():
    tree = json.loads(fetch(TREE, os.path.join(CACHE, 'tree.json')))
    paths = {}
    for t in tree['tree']:
        p = t['path']
        if t['type'] != 'blob' or not p.endswith('.svg') or '/Color/' not in p:
            continue
        parts = p.split('/')
        if parts[2] == 'Color' or '/Default/Color/' in p:
            paths.setdefault(parts[1], p)
    return paths

def tidy(svg, prefix):
    m = re.search(r'viewBox="([^"]+)"', svg)
    assert m and m.group(1) == '0 0 32 32', f'{prefix}: viewBox {m and m.group(1)}'
    root = re.search(r'<svg[^>]*>', svg).group(0)
    inner = re.sub(r'^.*?<svg[^>]*>|</svg>\s*$', '', svg.strip(), flags=re.S)
    # the outer frame's own fill (Fluent says «none» there): kept, or every stroke-only line comes out filled black
    fill = re.search(r'\sfill="([^"]+)"', root)
    if fill:
        inner = f'<g fill="{fill.group(1)}">{inner}</g>'
    ids = set(re.findall(r'\sid="([^"]+)"', inner))
    for i in sorted(ids, key=len, reverse=True):
        inner = re.sub(rf'(\sid="){re.escape(i)}"', rf'\g<1>{prefix}{i}"', inner)
        inner = inner.replace(f'url(#{i})', f'url(#{prefix}{i})').replace(f'href="#{i}"', f'href="#{prefix}{i}"')
    # two decimals are plenty on a 32x32 canvas, and they halve the files
    inner = re.sub(r'(-?\d+\.\d{3,})', lambda m: (f'{float(m.group(1)):.2f}').rstrip('0').rstrip('.'), inner)
    inner = re.sub(r'>\s+<', '><', inner)
    inner = re.sub(r'\s{2,}', ' ', inner)
    return inner.strip()

def slug(name):
    return re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')

HEADER = '''/**
 * The goods pictures of the «{ar}» decor (web/src/ui/decor/art.ts): full colour, each on a 32x32 canvas. Made by
 * web/scripts/decor-art.py; do not edit by hand. The ones in lower case are drawn there; the others are Fluent Emoji
 * (https://github.com/microsoft/fluentui-emoji), the «Color» set, under this licence:
 *
 * MIT License
 *
 * Copyright (c) Microsoft Corporation.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import type {{ ArtSet }} from '../art-types';
'''
AR = {'roastery': 'محمصة', 'market': 'سوبر ماركت', 'boutique': 'بوتيك', 'gym': 'جيم', 'tech': 'موبايلات وتقنية', 'beauty': 'بيوتي وسبا',
      'barber': 'حلاق', 'diner': 'مطعم وكافيه', 'sweets': 'حلواني', 'kids': 'حضانة', 'wedding': 'قاعة مناسبات', 'laundry': 'مغسلة',
      'bakery': 'مخبز', 'oud': 'عطور', 'garage': 'قطع غيار', 'library': 'مكتبة', 'pets': 'بيطري وبيت شوب', 'blueprint': 'ورشة',
      'atelier': 'ترزي', 'press': 'مطبعة', 'shop': 'محل', 'mall': 'مول', 'butcher': 'جزارة', 'materials': 'مواد بناء', 'timber': 'أخشاب',
      'optics': 'نظارات', 'florist': 'ورد وهدايا', 'tutor': 'سنتر دروس', 'arcade': 'بلايستيشن', 'stays': 'شقق وفندق', 'pharmacy': 'صيدلية', 'charge': 'شحن ومحافظ'}

def main():
    only = set(sys.argv[1:])
    paths = None
    os.makedirs(OUT, exist_ok=True)
    for key, spec in ART.items():
        if only and key not in only:
            continue
        hero = spec['hero']
        names = list(dict.fromkeys(spec['floor'] + hero[:3] + hero[3]))
        items = {}
        for n in names:
            k = n if n in DRAWN else slug(n)
            if n in DRAWN:
                items[k] = tidy(f'<svg viewBox="0 0 32 32">{DRAWN[n]}</svg>', f'{k}-')
            else:
                if paths is None:
                    paths = fluent_paths()
                assert n in paths, f'{key}: no Fluent picture named «{n}»'
                try:
                    svg = fetch(FLUENT + paths[n].replace(' ', '%20'), os.path.join(CACHE, paths[n]))
                except Exception:  # jsDelivr refuses a few big files: the same file from GitHub itself
                    svg = fetch(RAW + paths[n].replace(' ', '%20'), os.path.join(CACHE, paths[n]))
                items[k] = tidy(svg, f'{k}-')
        key_of = lambda n: n if n in DRAWN else slug(n)
        body = ',\n'.join(f'    {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}' for k, v in items.items())
        ts = (HEADER.format(ar=AR[key]) + '\nconst art: ArtSet = {\n  items: {\n' + body + ',\n  },\n'
              + f'  floor: {json.dumps([key_of(n) for n in spec["floor"]])},\n'
              + f'  hero: {{ main: {json.dumps(key_of(hero[0]))}, two: {json.dumps(key_of(hero[1]))}, three: {json.dumps(key_of(hero[2]))}, scatter: {json.dumps([key_of(n) for n in hero[3]])} }},\n'
              + '};\nexport default art;\n')
        open(os.path.join(OUT, f'{key}.ts'), 'w', encoding='utf-8').write(ts)
        print(f'{key:10} {len(items):2} pictures {len(ts) // 1024:4} KB')

if __name__ == '__main__':
    main()
