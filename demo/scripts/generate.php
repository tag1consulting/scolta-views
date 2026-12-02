<?php

/**
 * @file
 * Generates the demo's articles: drush php:script scripts/generate.php COUNT.
 *
 * Seeded, so every run with the same count produces the same site.
 */

declare(strict_types=1);

use Drupal\file\Entity\File;
use Drupal\node\Entity\Node;
use Drupal\taxonomy\Entity\Term;

$count = (int) ($extra[0] ?? 5000);
mt_srand(20261201);

$pick = fn(array $list) => $list[mt_rand(0, count($list) - 1)];

$words = explode(' ', 'the of and to a in is that for it as was with be by on not he this are or his from at which but have an they you were her she there been one all we their has would when if so no will more can who out about up said them some could into than its time only other new then two may first any these like now my over such our man me even most made after also did many before must through back years where much your way well down should because each just those people how too little state good very make world still own see men work long here get both between life being under never day same another know while last might us great old year off come since against go came right used take three')
  + explode(' ', 'city river market energy school garden window research policy music country history family project water season village report system station island forest health program industry design coast language bridge museum library harvest storm winter summer valley mountain festival journey kitchen theater signal circuit network orbit planet engine harbor council budget election climate railway');

// A skew above 1 favours the common words at the front of the list.
$sentence = function (int $min, int $max, float $skew = 1.5) use ($words): string {
  $out = [];
  for ($i = mt_rand($min, $max); $i > 0; $i--) {
    $out[] = $words[(int) (count($words) * (mt_rand() / mt_getrandmax()) ** $skew)];
  }
  return ucfirst(implode(' ', $out));
};

$categories = explode(' ', 'Agriculture Architecture Art Astronomy Biology Business Chemistry Climate Computing Cooking Design Economics Education Energy Engineering Film Finance Gardening Geography Health History Language Law Literature Mathematics Medicine Music Oceans Philosophy Photography Physics Politics Psychology Religion Science Sports Technology Theatre Transport Travel');
$adjectives = explode(' ', 'amber ancient bright broken calm clever coastal cold crimson distant dry early electric empty fading fast fierce frozen gentle golden green hidden hollow honest hungry iron late little lonely loud lucky lunar marble mild modern narrow noble northern open pale patient plain proud quick quiet rapid rare restless rough round royal rural rusty salty secret silent silver simple slow small smooth solar southern spare steady still stone strange strong sudden sunny swift tall tidy urban vast velvet warm western wild windy wise wooden young');
$nouns = explode(' ', 'anchor archive atlas avenue badge banner basin beacon border branch breeze canal canyon castle cellar chapel circle cliff cloud comet compass corner cottage creek crystal desert engine field forge fountain frontier gallery garden gate glacier harbor heart horizon island jungle lantern ledger lighthouse market meadow mill mirror monument orchard palace pasture pavilion pier pillar plaza prairie quarry rampart ridge river rocket saddle shelter shore signal spire spring square summit tavern temple terrace tower trail valley village vineyard voyage wharf willow');

$terms = function (string $vid, array $names): array {
  $ids = [];
  foreach ($names as $name) {
    $term = Term::create(['vid' => $vid, 'name' => $name]);
    $term->save();
    $ids[] = (int) $term->id();
  }
  return $ids;
};
$categoryIds = $terms('category', $categories);

$tagNames = [];
foreach ($adjectives as $adjective) {
  foreach ($nouns as $noun) {
    $tagNames[] = "$adjective $noun";
  }
}
for ($i = count($tagNames) - 1; $i > 0; $i--) {
  $j = mt_rand(0, $i);
  [$tagNames[$i], $tagNames[$j]] = [$tagNames[$j], $tagNames[$i]];
}
$tagIds = $terms('tags', array_slice($tagNames, 0, 2000));

// Zipf: the tag at rank r is chosen in proportion to 1 / r.
$cumulative = [];
$sum = 0.0;
foreach ($tagIds as $rank => $id) {
  $sum += 1 / ($rank + 1);
  $cumulative[] = $sum;
}
$tag = function () use ($cumulative, $sum, $tagIds): int {
  $target = mt_rand() / mt_getrandmax() * $sum;
  [$low, $high] = [0, count($cumulative) - 1];
  while ($low < $high) {
    $mid = intdiv($low + $high, 2);
    $cumulative[$mid] < $target ? $low = $mid + 1 : $high = $mid;
  }
  return $tagIds[$low];
};

$images = [];
for ($i = 0; $i < 20; $i++) {
  $gd = imagecreatetruecolor(160, 100);
  imagefill($gd, 0, 0, imagecolorallocate($gd, mt_rand(40, 220), mt_rand(40, 220), mt_rand(40, 220)));
  imagefilledellipse($gd, mt_rand(30, 130), mt_rand(20, 80), 60, 60, imagecolorallocate($gd, 250, 250, 240));
  $uri = "public://demo-$i.png";
  imagepng($gd, \Drupal::service('file_system')->realpath('public://') . "/demo-$i.png");
  $file = File::create(['uri' => $uri, 'status' => 1]);
  $file->save();
  $images[] = (int) $file->id();
}

// Ten years of days, three publishing times a day: many exact ties.
$end = strtotime('2026-11-30 00:00:00 UTC');
$times = [9 * 3600, 12 * 3600, 17 * 3600 + 1800];

$start = microtime(TRUE);
for ($n = 1; $n <= $count; $n++) {
  $paragraphs = [];
  for ($p = mt_rand(3, 6); $p > 0; $p--) {
    $sentences = [];
    for ($s = mt_rand(3, 7); $s > 0; $s--) {
      $sentences[] = $sentence(8, 20) . '.';
    }
    $paragraphs[] = '<p>' . implode(' ', $sentences) . '</p>';
  }
  $tags = [];
  for ($t = mt_rand(0, 6); $t > 0; $t--) {
    $tags[$tag()] = TRUE;
  }
  $created = $end - mt_rand(0, 3649) * 86400 + $pick($times);
  Node::create([
    'type' => 'article',
    'title' => $sentence(3, 8, 0.7),
    'uid' => 1,
    'status' => 1,
    'created' => $created,
    'changed' => $created,
    'promote' => (int) (mt_rand(1, 10) === 1),
    'sticky' => (int) (mt_rand(1, 50) === 1),
    'body' => ['value' => implode("\n", $paragraphs), 'format' => 'basic_html'],
    'field_tags' => array_keys($tags),
    'field_category' => $pick($categoryIds),
    'field_image' => ['target_id' => $pick($images), 'alt' => ''],
  ])->save();
  if ($n % 1000 === 0) {
    printf("%d articles, %.0f per second\n", $n, $n / (microtime(TRUE) - $start));
    \Drupal::service('entity.memory_cache')->deleteAll();
  }
}
