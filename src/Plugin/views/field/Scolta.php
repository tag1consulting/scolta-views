<?php

declare(strict_types=1);

namespace Drupal\scolta_views\Plugin\views\field;

use Drupal\Core\Form\FormStateInterface;
use Drupal\views\Attribute\ViewsField;
use Drupal\views\Plugin\views\field\FieldPluginBase;

/**
 * A value from the page's fragment, rendered in the browser.
 */
#[ViewsField('scolta')]
class Scolta extends FieldPluginBase {

  /**
   * {@inheritdoc}
   */
  protected function defineOptions() {
    $options = parent::defineOptions();
    $options['format'] = ['default' => 'text'];
    return $options;
  }

  /**
   * {@inheritdoc}
   *
   * Rewriting, empty text and the other options of a server rendered field
   * have no meaning here, so only the label and the format are offered.
   */
  public function buildOptionsForm(&$form, FormStateInterface $form_state) {
    parent::buildOptionsForm($form, $form_state);
    $form = array_intersect_key($form, array_flip(['custom_label', 'label', 'exclude']));
    $form['format'] = [
      '#type' => 'radios',
      '#title' => $this->t('Format'),
      '#options' => [
        'text' => $this->t('Plain text'),
        'link' => $this->t('Link to the page'),
        'date' => $this->t('Date, from a Unix timestamp or Y-m-d'),
        'image' => $this->t('Image, from a URL'),
      ],
      '#default_value' => $this->options['format'],
    ];
  }

  /**
   * {@inheritdoc}
   */
  public function query() {}

}
