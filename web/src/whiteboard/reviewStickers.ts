// 100 × 100 illustrations, independent of the platform's emoji font.
// The first outline of each sticker follows the board's stroke control.
type Paint={d:string; fill:string; stroke?:string; width?:number; opacity?:number}
const paint=(d:string,fill:string,stroke?:string,width?:number,opacity?:number):Paint=>({d,fill,stroke,width,opacity})
const dot=(x:number,y:number,r:number,color:string)=>paint(
  'M'+(x-r)+' '+y+'a'+r+' '+r+' 0 1 1 '+(2*r)+' 0a'+r+' '+r+' 0 1 1 '+(-2*r)+' 0',color)
const highlight='#fff7ea',edge='#aa5421',dark='#7c331a',gold='#ffd247'
export const reviewStickers={
  praise:[
    paint('M23 41Q45 38 46 18C46 4 63 11 59 36H82Q91 36 90 44Q90 50 85 51Q91 58 84 64Q87 71 80 76Q86 87 76 88H56Q41 88 23 80Z','#ffdda2','currentColor',3.2),
    paint('M25 42Q48 39 48 19Q49 10 54 16Q49 47 26 47ZM61 39H82Q87 39 87 43H61Z',highlight,undefined,undefined,.75),
    paint('M27 74Q53 83 80 81Q80 86 75 86H55Q44 86 27 80Z','#f0a65e'),
    paint('M85 51H72M84 64H69M80 76H65','none',edge,3),
    paint('M12 35H23Q27 35 27 39V82Q27 86 23 86H12Q8 86 8 82V39Q8 35 12 35Z','#ef574c',dark,3.1),
    paint('M12 38H22Q24 38 24 40V81','none','#ffafa1',1.7),
    dot(17,76,5.3,dark),dot(17,76,2.2,highlight),
  ],
  muscle:[
    paint('M15 51Q22 51 29 56Q44 53 54 60L52 31Q48 34 44 31Q40 34 37 31Q33 33 30 30Q22 30 22 22C21 4 46 2 59 14Q63 17 66 28C70 41 84 58 84 76Q84 88 72 89Q39 98 15 89','#ffc77c','currentColor',3.2),
    paint('M17 54L28 58L18 66ZM25 22C25 7 47 6 58 17Q63 25 64 32Q60 22 54 24Q53 17 46 18Q44 14 39 17Q36 12 31 17Q28 16 25 22Z',highlight,undefined,undefined,.78),
    paint('M23 66C32 53 52 56 56 67Q40 59 23 66Z','#ffdbab'),
    paint('M15 88Q41 97 74 87Q82 86 82 74Q65 90 15 83Z','#efa452'),
    paint('M30 30L29 18M37 31L36 17M44 31L43 19M52 31L50 21Q54 34 60 28M29 56L21 64M54 60L57 74','none',edge,3.4),
  ],
  idea:[
    paint('M35 72C34 61 18 53 18 35A32 32 0 0 1 82 35C82 54 66 61 65 72Z','#ffbf23','currentColor',1.6),
    dot(50,35,29,gold),dot(46,30,24,'#ffe36e'),dot(43,26,18,'#ffed9d'),dot(42,25,14,'#fff6c6'),
    paint('M24 35Q25 12 49 8Q30 15 24 35M65 14Q66 20 71 21Q66 23 65 29Q63 22 59 21Q64 20 65 14M70 25L73 30L70 33L67 30Z','#fff'),
    paint('M45 72V51H55V72','none','#f19c1c',3.5),dot(44,51,4,'#f39413'),dot(56,51,4,'#f39413'),
    paint('M35 70Q50 74 65 70V88Q63 97 50 97Q37 97 35 88Z','#8b8790','#796664',1.3),
    paint('M36 71Q50 75 64 71V89Q43 92 36 87Z','#d2cfd8'),
    paint('M39 74V87M60 74V87','none','#f6f4ff',3),
    paint('M35 77Q49 81 65 77M35 84Q49 88 65 84M38 91Q49 94 62 91','none','#7d7072',2.1),
  ],
  thinking:[
    paint('M1 53C1 23 21 5 51 5S99 25 99 53C99 81 80 94 51 94S1 81 1 53Z','#ffbb19','currentColor',1.3),
    paint('M3 52Q7 7 51 7T97 52Q98 88 50 89T3 52Z',gold),
    paint('M6 47Q13 10 50 8Q85 8 95 44Q61 25 6 47Z','#ffe786'),
    ...[25,74].flatMap(x=>[dot(x,38,17,edge),dot(x,38,14,highlight),dot(x-3,33,6,dark),dot(x-4,31,1.9,'#fff')]),
    paint('M18 8Q27 2 30 14M60 23Q67 31 75 18','none',dark,3.1),
    paint('M37 64Q52 72 65 59Q55 76 37 64Z','#842c18'),
    paint('M39 77Q24 69 29 64Q32 60 53 71Q64 78 71 70Q77 65 83 70Q86 75 77 79C67 84 72 97 58 97Q39 96 39 77Z','#ffd854',edge,1.7),
    paint('M39 77L51 83','none',edge,1.8),
    paint('M32 65Q42 65 59 77M73 72Q78 68 81 72','none','#ffed92',2.5),
  ],
}
