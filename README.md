# Gestão V — instalação por cliente

Este projeto é uma aplicação web estática. O modelo de distribuição previsto é uma instalação e um projeto Firebase Spark independentes para cada cliente. O cliente deve ser proprietário do projeto Firebase e do domínio/conta de hospedagem que contratar; assim, seus dados e cotas não ficam misturados com os de outras lojas.

## Requisitos de operação

- Conexão com a internet durante a operação do PDV. A aplicação não conclui venda offline; a tela mantém o carrinho se a conexão cair.
- Navegador atualizado e conexão estável. A instalação permite configurar de 1 a 10 terminais de caixa, com uma sessão aberta por terminal. Leitor de código de barras configurado como teclado.
- Impressora térmica instalada no sistema operacional. O comprovante impresso é **não fiscal**.
- Projeto Firebase separado por cliente, no plano Spark. Cada projeto tem cotas próprias.

## Criar uma instalação

1. Crie o projeto Firebase na conta Google do cliente e mantenha o plano **Spark**. Escolha com cuidado a região do Firestore; ela não pode ser trocada depois.
2. Crie o banco Firestore no modo de produção e habilite Authentication com e-mail/senha.
3. Registre uma aplicação Web nas configurações do Firebase. Copie os valores do SDK para `assets/js/services/firebase-config.js`; use `firebase-config.example.js` como referência.
4. Adicione o domínio `PROJECT_ID.web.app` (e o domínio próprio, se houver) aos domínios autorizados do Firebase Authentication.
5. Instale o Firebase CLI no computador de implantação, entre na conta do cliente e associe o projeto:

   ```powershell
   firebase login
   firebase use --add
   firebase deploy --only firestore:rules,hosting
   ```

   O `firebase.json` deste repositório publica a aplicação estática e as regras. Não configure Cloud Functions, Cloud Storage, telefone/SMS ou qualquer serviço que exija Blaze sem a aprovação do cliente.

6. Crie a primeira conta de Authentication para a pessoa administradora. Copie o UID e crie em Firestore um documento `users/{UID}` com `fullName`, `username`, `email`, `role`, `accessLevel: "master"`, `permissions` (inclua `dashboard`, `cashier`, `sales`, `coupons`, `products`, `reports`, `deliveries`, `clients`, `suppliers`, `purchases`, `payables`, `users`, `settings`), `active: true` e `deleted: false`. Faça login e confirme o acesso antes de liberar o PDV.
7. Siga o Assistente de implantação em Configurações. Cadastre os dados da loja, defina os terminais, importe os produtos, confira quantidades e preços, teste a impressão e exporte o primeiro backup.
8. Registre num controle de implantação o ID do projeto, domínio, versão publicada, região do Firestore, responsável pelo acesso administrativo e data do último backup/restauração verificada. Nunca guarde senha de cliente nesse controle.

## Separar clientes e publicar atualizações

Faça uma cópia de instalação e use o Firebase project ID de um único cliente em cada uma. Antes de publicar uma atualização, faça backup pelo sistema, aplique-a primeiro numa instalação de teste e depois publique na instalação do cliente. Reaplique as regras Firestore a cada atualização que as modificar. Não use a mesma base Firebase para duas lojas.

O tema claro/escuro é uma preferência salva no navegador. A cor de destaque e o limite de desconto dos operadores ficam nas configurações da loja e são compartilhados entre os dispositivos. O limite inicial é 0%; um administrador pode configurá-lo entre 0% e 100%.

Cada terminal usa um bloqueio próprio no Firestore. O sistema suporta até 10 terminais, configurados em Configurações; diminuir essa quantidade não impede o fechamento de um caixa que já esteja aberto em um terminal removido.

O relatório de margem usa custo histórico capturado nas vendas novas. Vendas antigas sem esse dado aparecem na cobertura do relatório, em vez de receberem um custo atual enganoso. Devoluções preservam a venda original e registram a reposição de estoque e o reembolso como movimentações separadas. Protocolos de garantia seguem o prazo informado no cadastro do produto ou a política da loja.

O backup JSON mantém IDs para permitir restauração por documento e faz validação prévia. A importação substitui documentos com o mesmo ID e mantém os demais registros; movimentos de estoque e devoluções existentes são preservados por serem imutáveis. Usuários do Firebase Authentication e auditoria não são restaurados pelo arquivo. A importação pode parar no meio se a conexão ou uma regra do Firestore falhar; guarde uma cópia antes de restaurar.

O SDK de configuração Web fica visível no navegador; ele não é uma senha. A proteção depende das regras Firestore e dos perfis do Authentication. Nunca inclua credenciais administrativas ou chaves de serviço no JavaScript do navegador.

## Limites do Firebase Spark

As cotas podem mudar. Consulte a documentação oficial antes de cada instalação. Na consulta de 14/12/2026, a documentação do Firestore descrevia, para o banco gratuito: 1 GiB armazenado, 50 mil leituras/dia, 20 mil gravações/dia, 20 mil exclusões/dia e 10 GiB/mês de saída. Ao exceder a cota diária do Spark, aquele serviço pode ficar indisponível até o próximo ciclo; o sistema não ativa cobrança automaticamente porque permanece no Spark. O Hosting também tem cotas gratuitas próprias.

Backup gerenciado do Firestore, restauração e Point-in-Time Recovery exigem faturamento habilitado. Use a exportação do próprio sistema e mantenha uma cópia fora do computador da loja; teste a restauração antes de depender dela. No Spark, não há Cloud Functions para executar regras de negócio confiáveis no servidor. As transações do PDV rodam no cliente autenticado e são validadas pelas regras Firestore.

- [Planos e limites do Firebase](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans)
- [Cotas gratuitas e recursos pagos do Firestore](https://firebase.google.com/docs/firestore/pricing)
- [Transações do Firestore](https://firebase.google.com/docs/firestore/manage-data/transactions)

## Fora do escopo desta instalação

A emissão de NFC-e/NF-e não está ativada. O comprovante da aplicação é não fiscal e isso precisa ser comunicado claramente a cada cliente. A viabilidade, integração e custo de emissão fiscal serão decididos separadamente.
