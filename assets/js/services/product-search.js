function normalizeSearchValue(value) {
  return String(value || '')
    .trim()
    .toLocaleLowerCase('pt-BR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function getProductSearchScore(product, query) {
  const name = normalizeSearchValue(product.name);
  const barcode = normalizeSearchValue(product.barcode);
  const brand = normalizeSearchValue(product.brand);
  const supplier = normalizeSearchValue(product.supplier);
  const normalizedQuery = normalizeSearchValue(query);

  if (!normalizedQuery) return 0;
  if (name === normalizedQuery || barcode === normalizedQuery) return 1000;
  if (name.startsWith(normalizedQuery)) return 900;
  if (name.split(/\s+/).some((word) => word.startsWith(normalizedQuery))) return 800;
  if (barcode.startsWith(normalizedQuery)) return 750;
  if (brand.startsWith(normalizedQuery) || supplier.startsWith(normalizedQuery)) return 650;
  if (name.includes(normalizedQuery)) return 500;
  if (barcode.includes(normalizedQuery)) return 350;
  if (brand.includes(normalizedQuery) || supplier.includes(normalizedQuery)) return 250;
  return 0;
}

export function rankProductSearchResults(products, query) {
  const normalizedQuery = normalizeSearchValue(query);
  if (!normalizedQuery) return [];

  return (products || [])
    .map((product, index) => ({
      product,
      index,
      score: getProductSearchScore(product, normalizedQuery)
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ product }) => product);
}
