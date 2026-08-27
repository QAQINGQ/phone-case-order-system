const XLSX = require('xlsx-js-style');

const source = 'D:/Downloads/chrome/各站点信息匹配.xlsx';
const workbook = XLSX.readFile(source);

for (const name of workbook.SheetNames) {
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[name], {
    header: 1,
    defval: '',
    raw: false,
  });
  console.log(`SHEET=${name}; ROWS=${rows.length}; COLS=${Math.max(...rows.map((row) => row.length), 0)}`);
  console.log(JSON.stringify(rows.slice(0, 10)));
}
