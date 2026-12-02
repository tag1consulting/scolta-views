<?php

declare(strict_types=1);

namespace Drupal\scolta_views\Plugin\views\style;

use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\scolta_views\ScoltaIndex;
use Drupal\views\Attribute\ViewsStyle;
use Drupal\views\Plugin\views\style\StylePluginBase;

/**
 * An empty container the browser fills from the listing spec.
 */
#[ViewsStyle(
  id: 'scolta_listing',
  title: new TranslatableMarkup('Scolta listing'),
  help: new TranslatableMarkup('Rows rendered in the browser from the Scolta index.'),
  display_types: ['normal'],
  base: ['scolta_index'],
)]
class ScoltaListing extends StylePluginBase {

  /**
   * {@inheritdoc}
   */
  protected $usesRowPlugin = TRUE;

  /**
   * {@inheritdoc}
   */
  protected $usesFields = TRUE;

  public function __construct(array $configuration, $plugin_id, $plugin_definition, protected ScoltaIndex $index) {
    parent::__construct($configuration, $plugin_id, $plugin_definition);
  }

  /**
   * {@inheritdoc}
   */
  public function evenEmpty() {
    return TRUE;
  }

  /**
   * {@inheritdoc}
   */
  public function render() {
    $build['#cache']['tags'] = ['scolta_search_index'];
    $hash = $this->index->ensureSortsFile();
    if ($hash === NULL) {
      $build['#markup'] = $this->t('The Scolta index has not been built yet.');
      return $build;
    }
    $id = $this->view->dom_id;
    return $build + [
      '#type' => 'container',
      '#attributes' => ['data-scolta-views' => $id],
      '#attached' => [
        'library' => ['scolta_views/listing'],
        'drupalSettings' => [
          'scoltaViews' => [
            $id => $this->view->query->spec + [
              'index' => ['url' => $this->index->url(), 'hash' => $hash],
            ],
          ],
        ],
      ],
      'empty' => [
        '#type' => 'container',
        '#attributes' => ['data-scolta-views-empty' => '', 'hidden' => 'hidden'],
        'area' => $this->displayHandler->renderArea('empty', TRUE),
      ],
    ];
  }

}
