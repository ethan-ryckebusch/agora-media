<?php
// Modèle : la vraie configuration (agora-prive/config.php) est créée par installer.sh,
// envoyée chez OVH, et n'est JAMAIS enregistrée dans le dépôt.
return [
    'origine' => 'https://agora-media.fr',
    'github_api' => 'https://api.github.com',
    'jeton_robot' => '',
    'jeton_validation' => '',
    'smtp' => ['hote' => 'ssl://ssl0.ovh.net:465', 'identifiant' => 'contact@agora-media.fr', 'mdp' => ''],
    'cle' => '',               // 64 caractères hexadécimaux aléatoires
    'admin' => ['nom' => '', 'email' => ''],
];
