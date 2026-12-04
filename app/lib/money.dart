// Amounts travel as integer paise. Shown as whole rupees with Indian digit grouping (1,00,000).
String rupees(num? paise) {
  final n = ((paise ?? 0) / 100).round();
  final s = n.abs().toString();
  if (s.length <= 3) return '${n < 0 ? '-' : ''}₹$s';
  final head = s.substring(0, s.length - 3), tail = s.substring(s.length - 3);
  final b = StringBuffer();
  for (var i = 0; i < head.length; i++) {
    if (i > 0 && (head.length - i) % 2 == 0) b.write(',');
    b.write(head[i]);
  }
  return '${n < 0 ? '-' : ''}₹$b,$tail';
}
