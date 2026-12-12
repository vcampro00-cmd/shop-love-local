# Roadmap

## En cours
- [x] Corriger la confirmation WhatsApp des ventes en espèces sans acompte — tests du formulaire, validation et message ; Ben Oumar enregistré pour le 15/12.
- [x] Confirmation de Ben Oumar envoyée et livraison confirmée par WhatsApp : 300 € à payer le 15/12/2026, 0 € reçu ; publier la correction pour les prochains ajouts.
- [x] Paiement en 3 fois dans le panier, avec code propriétaire, contrat, prélèvements et suivi des deux échéances restantes — achat Stripe fictif et solde vérifiés, 96 tests approuvés.
- [ ] Avis par e-mail au propriétaire à chaque nouvelle commande — bloqué : il faut un domaine d'envoi qui lui appartient (gmail.com ne peut pas être expéditeur vérifié). En attendant, les commandes s'affichent dans « Commandes reçues ».

## Ouvert (à la demande du client)
- [ ] Passer les paiements du mode test au mode réel — bloqué : il faut finaliser les coordonnées de l'entreprise et le compte bancaire dans l'onglet de paiement.
- [ ] Connexion avec Google, s'il la veut pour ses clients.
- [ ] Le client veut réécrire lui-même la description du Duo Android dans `/editar`.
- Caisse: entrées automatiques (paiements reçus) + sorties manuelles — fait
- Rappels WhatsApp automatiques le jour du paiement — modèles approuvés par Meta, envois vérifiés (4 rappels en retard envoyés le 25/10)
- [ ] Confirmer la destination des messages entrants (Connectors → WhatsApp → Incoming messages) — la boîte de réception `whatsapp_webhook_events` est restée vide après les envois
- [ ] Numéro de DAMPOU (6666666666) à corriger : le rappel automatique échouera tant que ce numéro reste faux
- [ ] Confirmation du numéro par code WhatsApp — bloqué : Meta n'autorise les messages de code (AUTHENTICATION) qu'après la vérification de l'entreprise dans le Centre de sécurité ; tentative refusée le 25/10 (erreur permission 2388185)
