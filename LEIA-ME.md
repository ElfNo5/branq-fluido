# Branquitude em foco

Pasta pronta para o Streamlit Community Cloud.

## Publicar
1. No GitHub, crie um repositório e envie tudo desta pasta, mantendo as pastas `pages`, `sala_link`, `static` e `.streamlit`.
2. Em share.streamlit.io: **Create app** → repositório, branch e `app.py`.
3. Abra `https://branquitude-em-foco.streamlit.app` no computador e no celular antes do dia.

Já publicou este app antes? Troque os arquivos do repositório pelos desta pasta (todos, inclusive as pastas): o app se atualiza sozinho em um minuto.

## No dia
- **Projetor:** `https://branquitude-em-foco.streamlit.app`, tela cheia com **F**. → avança, ← volta, **B** apaga a tela.
- **Tela do notebook:** `https://branquitude-em-foco.streamlit.app/Apresentador`, no mesmo navegador: roteiro, quem fala agora, o que vem, cronômetro. Um link por pessoa: `…/Apresentador?quem=Leo`.
- Abra o link uns dez minutos antes: o Streamlit põe apps parados para dormir.

## Sala ao vivo
- No projetor, a tecla **Q** mostra o QR da sala (o código é do aparelho que apresenta e continua o mesmo se a página recarregar).
- Quem entra pelo QR vê o slide mudar junto com o projetor, com meio segundo de atraso (perto de um segundo com a sala cheia). Se a pessoa passar um slide por conta própria, aparece **↺ voltar ao vivo**.
- **Seu celular:** na página do apresentador, **abrir no celular** mostra um QR só seu: o roteiro acompanha o projetor e ◀ ▶ passam os slides. Esse QR leva a chave da sala: não mostre no projetor.
- Antes do dia, teste com um celular no QR da sala, no Wi-Fi do lugar e nos dados móveis: o slide tem que mudar junto. Se não mudar, o arquivo offline é o plano B.

## Roteiros
- `roteiro-leo.pdf`, `roteiro-lucas.pdf`, `roteiro-geral.pdf`: aparecem para baixar no topo da página do apresentador.

## Para saber
- Repositório público = tudo o que está no `deck.html` fica público, inclusive o roteiro, que viaja dentro dele.
- Se trocar o `deck.html`, troque também os PDFs do roteiro.
- Testar no seu computador: `pip install streamlit` e `streamlit run app.py`.
