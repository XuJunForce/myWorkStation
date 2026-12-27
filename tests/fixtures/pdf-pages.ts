// A small, deterministic document for attachment tests in engines without page.pdf().
// Every byte is ASCII so offsets in the cross-reference table are string positions.
export function twoPagePdf(): Buffer {
  const page = (id:number) => '<</Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources <</Font <</F1 3 0 R>>>> /Contents '+id+' 0 R>>'
  const content = (label:string) => {
    const text='BT /F1 16 Tf 40 780 Td ('+label+') Tj ET\n'
    return '<</Length '+text.length+'>>\nstream\n'+text+'endstream'
  }
  const objects=[
    '<</Type /Catalog /Pages 2 0 R>>',
    '<</Type /Pages /Kids [4 0 R 5 0 R] /Count 2>>',
    '<</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>',
    page(6),page(7),content('Page One'),content('Page Two - bookmarks')
  ]
  let bytes='%PDF-1.4\n'
  const offsets=['0000000000 65535 f ']
  for(const obj of objects){
    const id=offsets.length
    offsets.push(String(bytes.length).padStart(10,'0')+' 00000 n ')
    bytes+=id+' 0 obj\n'+obj+'\nendobj\n'
  }
  const start=bytes.length
  bytes+='xref\n0 '+offsets.length+'\n'+offsets.join('\n')+'\ntrailer\n<</Root 1 0 R /Size '+offsets.length+'>>\nstartxref\n'+start+'\n%%EOF\n'
  return Buffer.from(bytes,'ascii')
}
