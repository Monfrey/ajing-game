# Resumos de pontuação para paginação do feed

Estas Functions mantêm, por membro, os pontos vitalícios, o total da temporada atual e os fatores de pontuação de cada captura. O feed consulta uma página de publicações e busca os fatores somente dos autores exibidos. A classificação geral e a da temporada acompanham a coleção compacta `rankSummaries` em tempo real; campeonatos e o histórico de campeões ainda consultam o histórico completo quando abertos.

## Implantação

No terminal, na pasta deste projeto:

```powershell
firebase deploy --only functions
```

Publique também as regras em `firestore-rules-completas-feed-paginado-2026-12-14.txt` e atualize o `index.html` no site. A regra nova permite que membros ativos leiam `scoreSummaries`, impede gravações pelo navegador e protege `config/feedScoreMeta` para que apenas a Function controle o estado da preparação.

Depois de Functions, regras e `index.html` estarem publicados, entre como administrador e clique **Preparar paginação** uma única vez. A preparação lê o histórico atual e grava os resumos do feed e do ranking. Ao abrir a classificação, a tela acompanha em tempo real somente `rankSummaries` e `profiles`; se mudar a temporada, a Function atualiza os resumos uma vez para o novo período. Enquanto a preparação não terminar, o feed e a classificação usam o carregamento completo atual.

## Funcionamento

- A primeira consulta do feed usa `orderBy(created, desc)` e `limit`; as próximas páginas usam `startAfter` quando a pessoa chega ao fim. Cada página contém até 15 posts (14 em telas estreitas para completar linhas).
- Para os cards do feed, o navegador busca o resumo de pontuação e o perfil somente dos autores daquela página. Os resumos ficam em cache local por 60 segundos e os perfis por 15 minutos.
- O resumo é recalculado quando os dados que alteram pontuação de uma publicação mudam, e quando a lista de pontos das espécies muda.
- A Function atualiza uma linha compacta por membro para o total geral e para a temporada ativa. Os documentos não incluem o mapa de pontuação por publicação usado pelo feed.
- As alterações de publicações pontuáveis atualizam o resumo e a classificação sem manter um listener de todos os posts. A tela do ranking mantém listeners somente enquanto estiver aberta.
- Curtidas e alterações de campos sem relação com pontuação não iniciam o recálculo do resumo.
- A preparação inicial é repetível e não altera os documentos de publicações nem os pontos salvos nelas.
